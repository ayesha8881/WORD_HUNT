/**
 * api/index.js
 * Vercel Serverless Function handler for Word Hunt multiplayer rooms.
 *
 * Supports:
 * - Upstash Redis / Vercel KV REST storage automatically when
 *   UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL + KV_REST_API_TOKEN)
 *   are set in Vercel Environment Variables.
 * - Module-scoped in-memory fallback when no Redis env vars are configured.
 * - Lazy timestamp-based round transitions (countdown -> playing -> finished),
 *   so synchronized timers work reliably in stateless serverless environments.
 */

"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const WordHuntSolver = require("../solver.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard"]);
const ALLOWED_DURATIONS = new Set([60, 120, 180, 240, 300]);
const COUNTDOWN_MS = 3000;
const MAX_PLAYERS_PER_ROOM = 12;
const MAX_BODY_BYTES = 16 * 1024;
const ROOM_TTL_SECONDS = 30 * 60;
const PLAYER_OFFLINE_MS = 18 * 1000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

// Load tiered lexicon once per cold start
const lexiconPath = path.join(ROOT_DIR, "data", "lexicon.txt");
const fallbackWordsPath = path.join(ROOT_DIR, "words.txt");
const dictionarySourcePath = fs.existsSync(lexiconPath) ? lexiconPath : fallbackWordsPath;
const lexiconText = fs.readFileSync(dictionarySourcePath, "utf8");
const dictionarySize = WordHuntSolver.loadWordListFromText(lexiconText);

// Optional Upstash Redis / Vercel KV REST configuration (zero external dependencies)
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "").replace(/\/$/, "");
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);

// Fallback in-memory room store (for warm single-instance serverless / local testing)
/** @type {Map<string, { data: object, expiresAt: number }>} */
const memoryRooms = new Map();

// Cache solved boards per instance so word submissions don't re-solve every call
/** @type {Map<string, Map<string, number[]>>} */
const solutionCache = new Map();

function getBoardSolution(board, difficulty) {
  const key = `${difficulty}:${board.join("")}`;
  let sol = solutionCache.get(key);
  if (!sol) {
    sol = WordHuntSolver.solveBoard(board, difficulty);
    if (solutionCache.size > 100) {
      const oldestKey = solutionCache.keys().next().value;
      solutionCache.delete(oldestKey);
    }
    solutionCache.set(key, sol);
  }
  return sol;
}

async function redisCommand(commandArgs) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(commandArgs)
  });

  if (!res.ok) {
    throw new Error(`Redis REST error (HTTP ${res.status}).`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error);
  }
  return json.result;
}

function roomKey(code) {
  return `wordhunt:room:${code}`;
}

async function loadRoom(code) {
  if (USE_REDIS) {
    const raw = await redisCommand(["GET", roomKey(code)]);
    if (!raw) return null;
    try {
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (_err) {
      return null;
    }
  }

  const entry = memoryRooms.get(code);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryRooms.delete(code);
    return null;
  }
  return entry.data;
}

async function saveRoom(room) {
  room.lastActivityAt = Date.now();
  if (USE_REDIS) {
    await redisCommand(["SET", roomKey(room.code), JSON.stringify(room), "EX", String(ROOM_TTL_SECONDS)]);
    return;
  }
  memoryRooms.set(room.code, {
    data: room,
    expiresAt: Date.now() + ROOM_TTL_SECONDS * 1000
  });
}

async function deleteRoom(code) {
  if (USE_REDIS) {
    await redisCommand(["DEL", roomKey(code)]);
    return;
  }
  memoryRooms.delete(code);
}

function generateId(bytes = 8) {
  return crypto.randomBytes(bytes).toString("hex");
}

async function generateRoomCode() {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = "";
    const randomBytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      code += ROOM_CODE_ALPHABET[randomBytes[i] % ROOM_CODE_ALPHABET.length];
    }
    const existing = await loadRoom(code);
    if (!existing) return code;
  }
  throw new Error("Could not allocate a unique room code.");
}

function sanitizeName(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, 20);
}

function normalizeCode(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function getRankedPlayers(room) {
  return room.players.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.words.length !== a.words.length) return b.words.length - a.words.length;
    if (a.lastScoreAt !== b.lastScoreAt) return a.lastScoreAt - b.lastScoreAt;
    return a.joinedAt - b.joinedAt;
  });
}

function getLongestWord(words) {
  let longest = "";
  for (let i = 0; i < words.length; i++) {
    if (words[i].length > longest.length) {
      longest = words[i];
    }
  }
  return longest;
}

function finalizeRound(room) {
  room.status = "finished";
  const ranked = getRankedPlayers(room);
  const topScore = ranked.length > 0 ? ranked[0].score : 0;
  const winnerIds = [];

  if (ranked.length > 0 && topScore > 0) {
    for (const player of ranked) {
      if (player.score === topScore) {
        winnerIds.push(player.id);
      } else {
        break;
      }
    }
  }

  room.winnerIds = winnerIds;

  if (ranked.length >= 2 && winnerIds.length > 0) {
    for (const player of room.players) {
      if (winnerIds.includes(player.id)) {
        player.wins += 1;
      }
    }
  }
}

/**
 * Lazily advances timed room transitions based on wall-clock timestamps.
 * Returns true if the room state changed and should be saved.
 */
function advanceRoomClock(room) {
  const now = Date.now();
  let changed = false;

  if (room.status === "countdown" && room.countdownEndsAt && now >= room.countdownEndsAt) {
    const startTime = room.countdownEndsAt;
    room.status = "playing";
    room.countdownEndsAt = null;
    room.roundStartedAt = startTime;
    room.roundEndsAt = startTime + room.durationSeconds * 1000;
    changed = true;
  }

  if (room.status === "playing" && room.roundEndsAt && now >= room.roundEndsAt) {
    finalizeRound(room);
    changed = true;
  }

  return changed;
}

function checkAllPlayersFinished(room) {
  if (room.status !== "playing" || room.players.length === 0) return false;

  const now = Date.now();
  let anyFinishedEarly = false;
  let unfinishedTotal = 0;
  let activeConnectedUnfinished = 0;

  for (const player of room.players) {
    const isConnected = now - (player.lastSeenAt || 0) <= PLAYER_OFFLINE_MS;
    if (player.finishedEarly) {
      anyFinishedEarly = true;
    } else {
      unfinishedTotal += 1;
      if (isConnected) {
        activeConnectedUnfinished += 1;
      }
    }
  }

  if (anyFinishedEarly && (unfinishedTotal === 0 || activeConnectedUnfinished === 0)) {
    finalizeRound(room);
    return true;
  }
  return false;
}

function serializeRoom(room, viewerPlayerId) {
  const now = Date.now();
  const revealBoard = room.status === "playing" || room.status === "finished";
  const revealAllWords = room.status === "finished";
  const ranked = getRankedPlayers(room);

  const players = ranked.map((player, index) => {
    const isConnected = now - (player.lastSeenAt || 0) <= PLAYER_OFFLINE_MS;
    const entry = {
      id: player.id,
      name: player.name,
      rank: index + 1,
      score: player.score,
      wordCount: player.words.length,
      finishedEarly: player.finishedEarly,
      wins: player.wins,
      connected: isConnected,
      isHost: player.id === room.hostId
    };

    if (revealAllWords) {
      entry.words = player.words.slice();
      entry.longestWord = getLongestWord(player.words);
    }

    return entry;
  });

  const viewer = viewerPlayerId
    ? room.players.find((p) => p.id === viewerPlayerId) || null
    : null;

  return {
    code: room.code,
    hostId: room.hostId,
    difficulty: room.difficulty,
    durationSeconds: room.durationSeconds,
    status: room.status,
    roundNumber: room.roundNumber,
    board: revealBoard && room.board ? room.board.slice() : null,
    totalBoardWords: revealBoard ? room.totalBoardWords : 0,
    countdownEndsAt: room.countdownEndsAt,
    roundStartedAt: room.roundStartedAt,
    roundEndsAt: room.roundEndsAt,
    winnerIds: room.status === "finished" ? room.winnerIds.slice() : [],
    players,
    myWords: viewer ? viewer.words.slice() : [],
    myScore: viewer ? viewer.score : 0,
    myFinishedEarly: viewer ? viewer.finishedEarly : false,
    serverNow: now
  };
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

function readJsonBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === "string") {
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch (_err) {
      return Promise.reject(Object.assign(new Error("Invalid JSON request body."), { statusCode: 400 }));
    }
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request payload too large."), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch (_err) {
        reject(Object.assign(new Error("Invalid JSON request body."), { statusCode: 400 }));
      }
    });

    req.on("error", reject);
  });
}

module.exports = async function handler(req, res) {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = parsedUrl.pathname;

    // Health check
    if (req.method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        dictionarySize,
        transport: "poll",
        storage: USE_REDIS ? "redis" : "memory",
        serverNow: Date.now()
      });
      return;
    }

    // Create room
    if (req.method === "POST" && pathname === "/api/rooms") {
      const body = await readJsonBody(req);
      const name = sanitizeName(body.name);
      if (!name) {
        sendJson(res, 400, { error: "Please enter a display name (1–20 characters)." });
        return;
      }

      const difficulty = ALLOWED_DIFFICULTIES.has(body.difficulty) ? body.difficulty : "easy";
      const durationSeconds = ALLOWED_DURATIONS.has(Number(body.durationSeconds))
        ? Number(body.durationSeconds)
        : 180;

      const code = await generateRoomCode();
      const playerId = generateId();
      const now = Date.now();

      const room = {
        code,
        hostId: playerId,
        difficulty,
        durationSeconds,
        status: "lobby",
        roundNumber: 0,
        board: null,
        totalBoardWords: 0,
        countdownEndsAt: null,
        roundStartedAt: null,
        roundEndsAt: null,
        winnerIds: [],
        players: [
          {
            id: playerId,
            name,
            score: 0,
            words: [],
            finishedEarly: false,
            lastScoreAt: 0,
            wins: 0,
            joinedAt: now,
            lastSeenAt: now
          }
        ],
        lastActivityAt: now
      };

      await saveRoom(room);
      sendJson(res, 201, {
        playerId,
        room: serializeRoom(room, playerId)
      });
      return;
    }

    // Room-scoped endpoints: /api/rooms/:code[/action]
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/([a-z-]+))?$/);
    if (!roomMatch) {
      sendJson(res, 404, { error: "API route not found." });
      return;
    }

    const code = normalizeCode(roomMatch[1]);
    const action = roomMatch[2] || "";
    const room = await loadRoom(code);

    if (!room) {
      sendJson(res, 404, {
        error: `Room "${code}" was not found. Check the code or create a new room.`
      });
      return;
    }

    const clockChanged = advanceRoomClock(room);

    // Poll state: GET /api/rooms/:code/state?playerId=...
    if (req.method === "GET" && action === "state") {
      const playerId = parsedUrl.searchParams.get("playerId") || "";
      const player = room.players.find((p) => p.id === playerId);
      if (!player) {
        sendJson(res, 404, { error: "Player is not in this room." });
        return;
      }

      const now = Date.now();
      const shouldSavePresence = now - (player.lastSeenAt || 0) >= 4000;
      player.lastSeenAt = now;

      if (clockChanged || shouldSavePresence) {
        await saveRoom(room);
      }

      sendJson(res, 200, { room: serializeRoom(room, playerId) });
      return;
    }

    // Join or reconnect: POST /api/rooms/:code/join
    if (req.method === "POST" && action === "join") {
      const body = await readJsonBody(req);
      const existingId = typeof body.playerId === "string" ? body.playerId.trim() : "";
      const now = Date.now();

      if (existingId) {
        const existingPlayer = room.players.find((p) => p.id === existingId);
        if (existingPlayer) {
          const updatedName = sanitizeName(body.name);
          if (updatedName) existingPlayer.name = updatedName;
          existingPlayer.lastSeenAt = now;
          await saveRoom(room);
          sendJson(res, 200, {
            playerId: existingId,
            room: serializeRoom(room, existingId)
          });
          return;
        }
      }

      const name = sanitizeName(body.name);
      if (!name) {
        sendJson(res, 400, { error: "Please enter a display name (1–20 characters)." });
        return;
      }

      if (room.players.length >= MAX_PLAYERS_PER_ROOM) {
        sendJson(res, 409, { error: `This room is full (max ${MAX_PLAYERS_PER_ROOM} players).` });
        return;
      }

      const playerId = generateId();
      room.players.push({
        id: playerId,
        name,
        score: 0,
        words: [],
        finishedEarly: false,
        lastScoreAt: 0,
        wins: 0,
        joinedAt: now,
        lastSeenAt: now
      });

      await saveRoom(room);
      sendJson(res, 200, {
        playerId,
        room: serializeRoom(room, playerId)
      });
      return;
    }

    // Update settings (Host only): POST /api/rooms/:code/settings
    if (req.method === "POST" && action === "settings") {
      const body = await readJsonBody(req);
      if (body.playerId !== room.hostId) {
        sendJson(res, 403, { error: "Only the room host can change round settings." });
        return;
      }
      if (room.status === "playing" || room.status === "countdown") {
        sendJson(res, 409, { error: "Settings cannot be changed while a round is in progress." });
        return;
      }

      if (body.difficulty !== undefined && ALLOWED_DIFFICULTIES.has(body.difficulty)) {
        room.difficulty = body.difficulty;
      }
      if (body.durationSeconds !== undefined && ALLOWED_DURATIONS.has(Number(body.durationSeconds))) {
        room.durationSeconds = Number(body.durationSeconds);
      }

      const host = room.players.find((p) => p.id === body.playerId);
      if (host) host.lastSeenAt = Date.now();

      await saveRoom(room);
      sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
      return;
    }

    // Start round (Host only): POST /api/rooms/:code/start
    if (req.method === "POST" && action === "start") {
      const body = await readJsonBody(req);
      if (body.playerId !== room.hostId) {
        sendJson(res, 403, { error: "Only the room host can start the round." });
        return;
      }
      if (room.status === "playing" || room.status === "countdown") {
        sendJson(res, 409, { error: "A round is already running." });
        return;
      }

      if (body.difficulty !== undefined && ALLOWED_DIFFICULTIES.has(body.difficulty)) {
        room.difficulty = body.difficulty;
      }
      if (body.durationSeconds !== undefined && ALLOWED_DURATIONS.has(Number(body.durationSeconds))) {
        room.durationSeconds = Number(body.durationSeconds);
      }

      const generated = WordHuntSolver.generateBoard(room.difficulty);
      const now = Date.now();

      room.roundNumber += 1;
      room.board = generated.board;
      room.totalBoardWords = generated.words.size;
      room.winnerIds = [];
      room.status = "countdown";
      room.countdownEndsAt = now + COUNTDOWN_MS;
      room.roundStartedAt = null;
      room.roundEndsAt = null;

      for (const player of room.players) {
        player.score = 0;
        player.words = [];
        player.finishedEarly = false;
        player.lastScoreAt = 0;
        if (player.id === body.playerId) {
          player.lastSeenAt = now;
        }
      }

      solutionCache.set(`${room.difficulty}:${room.board.join("")}`, generated.words);
      await saveRoom(room);
      sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
      return;
    }

    // Submit word: POST /api/rooms/:code/word
    if (req.method === "POST" && action === "word") {
      const body = await readJsonBody(req);
      const player = room.players.find((p) => p.id === body.playerId);
      if (!player) {
        sendJson(res, 404, { error: "Player is not in this room." });
        return;
      }

      player.lastSeenAt = Date.now();

      if (room.status !== "playing") {
        if (clockChanged) await saveRoom(room);
        sendJson(res, 200, {
          accepted: false,
          reason: "round_not_active",
          message: "The round is not active.",
          room: serializeRoom(room, body.playerId)
        });
        return;
      }

      if (player.finishedEarly) {
        sendJson(res, 200, {
          accepted: false,
          reason: "finished_early",
          message: "You already finished early for this round."
        });
        return;
      }

      const word = typeof body.word === "string" ? body.word.trim().toLowerCase() : "";
      if (word.length < WordHuntSolver.MIN_WORD_LENGTH) {
        sendJson(res, 200, {
          accepted: false,
          reason: "too_short",
          message: "Too short — words must be at least 3 letters."
        });
        return;
      }

      if (!WordHuntSolver.isInWordList(word, room.difficulty)) {
        const wordTier = WordHuntSolver.lookupTier(word);
        const tierLabel = WordHuntSolver.TIER_LABELS[wordTier];
        const activeLabel = WordHuntSolver.TIER_LABELS[WordHuntSolver.TIER_IDS[room.difficulty] || 1];
        const msg = wordTier > 0 && tierLabel
          ? `"${word.toUpperCase()}" is a ${tierLabel}-tier word (not in ${activeLabel} mode).`
          : `"${word.toUpperCase()}" is not in word list.`;
        sendJson(res, 200, {
          accepted: false,
          reason: "not_in_dictionary",
          message: msg
        });
        return;
      }

      const solution = room.board ? getBoardSolution(room.board, room.difficulty) : null;
      if (!solution || !solution.has(word)) {
        sendJson(res, 200, {
          accepted: false,
          reason: "not_on_board",
          message: `"${word.toUpperCase()}" is not on this board.`
        });
        return;
      }

      if (player.words.includes(word)) {
        sendJson(res, 200, {
          accepted: false,
          reason: "already_found",
          message: `"${word.toUpperCase()}" was already found.`
        });
        return;
      }

      const points = WordHuntSolver.scoreWord(word);
      player.words.push(word);
      player.score += points;
      player.lastScoreAt = Date.now();

      await saveRoom(room);
      sendJson(res, 200, {
        accepted: true,
        word,
        points,
        score: player.score,
        wordCount: player.words.length,
        room: serializeRoom(room, body.playerId)
      });
      return;
    }

    // Finish early: POST /api/rooms/:code/finish
    if (req.method === "POST" && action === "finish") {
      const body = await readJsonBody(req);
      const player = room.players.find((p) => p.id === body.playerId);
      if (!player) {
        sendJson(res, 404, { error: "Player is not in this room." });
        return;
      }

      player.lastSeenAt = Date.now();
      if (room.status === "playing") {
        player.finishedEarly = true;
        checkAllPlayersFinished(room);
      }

      await saveRoom(room);
      sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
      return;
    }

    // Leave room: POST /api/rooms/:code/leave
    if (req.method === "POST" && action === "leave") {
      const body = await readJsonBody(req);
      const idx = room.players.findIndex((p) => p.id === body.playerId);
      if (idx !== -1) {
        room.players.splice(idx, 1);
      }

      if (room.players.length === 0) {
        await deleteRoom(room.code);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (room.hostId === body.playerId) {
        const now = Date.now();
        const sorted = room.players.slice().sort((a, b) => a.joinedAt - b.joinedAt);
        const connectedCandidate = sorted.find((p) => now - (p.lastSeenAt || 0) <= PLAYER_OFFLINE_MS);
        room.hostId = (connectedCandidate || sorted[0]).id;
      }

      checkAllPlayersFinished(room);
      await saveRoom(room);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (clockChanged) {
      await saveRoom(room);
    }
    sendJson(res, 405, { error: "Method not allowed." });
  } catch (err) {
    const statusCode = err && err.statusCode ? err.statusCode : 500;
    if (!res.headersSent) {
      sendJson(res, statusCode, { error: err.message || "Internal server error." });
    }
  }
};
