/**
 * server.js
 * Zero-dependency Node.js HTTP + SSE server for Word Hunt.
 * Serves the static web app and powers synchronized "Compete with Friends" rooms.
 *
 * Usage:
 *   node server.js
 *   PORT=8001 node server.js
 */

"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const WordHuntSolver = require("./solver.js");

const ROOT_DIR = __dirname;
const DEFAULT_PORT = Number(process.env.PORT) || 8000;
const HOST = process.env.HOST || "";

const ALLOWED_DIFFICULTIES = new Set(["easy", "medium", "hard"]);
const ALLOWED_DURATIONS = new Set([60, 120, 180, 240, 300]);
const COUNTDOWN_MS = 3000;
const MAX_PLAYERS_PER_ROOM = 12;
const MAX_BODY_BYTES = 16 * 1024;
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

// Load tiered lexicon once at server startup so board generation & validation match the browser solver
const lexiconPath = path.join(ROOT_DIR, "data", "lexicon.txt");
const fallbackWordsPath = path.join(ROOT_DIR, "words.txt");
const dictionarySourcePath = fs.existsSync(lexiconPath) ? lexiconPath : fallbackWordsPath;
const lexiconText = fs.readFileSync(dictionarySourcePath, "utf8");
const dictionarySize = WordHuntSolver.loadWordListFromText(lexiconText);

/** @type {Map<string, object>} */
const rooms = new Map();

function generateId(bytes = 8) {
  return crypto.randomBytes(bytes).toString("hex");
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = "";
    const randomBytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      code += ROOM_CODE_ALPHABET[randomBytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) {
      return code;
    }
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
  return Array.from(room.players.values()).sort((a, b) => {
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

function serializeRoom(room, viewerPlayerId) {
  const revealBoard = room.status === "playing" || room.status === "finished";
  const revealAllWords = room.status === "finished";
  const ranked = getRankedPlayers(room);

  const players = ranked.map((player, index) => {
    const entry = {
      id: player.id,
      name: player.name,
      rank: index + 1,
      score: player.score,
      wordCount: player.words.length,
      finishedEarly: player.finishedEarly,
      wins: player.wins,
      connected: player.connected,
      isHost: player.id === room.hostId
    };

    if (revealAllWords) {
      entry.words = player.words.slice();
      entry.longestWord = getLongestWord(player.words);
    }

    return entry;
  });

  const viewer = viewerPlayerId ? room.players.get(viewerPlayerId) : null;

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
    serverNow: Date.now()
  };
}

function broadcastRoom(room) {
  room.lastActivityAt = Date.now();
  for (const [playerId, clientSet] of room.sseClients.entries()) {
    const payload = `event: state\ndata: ${JSON.stringify(serializeRoom(room, playerId))}\n\n`;
    for (const res of clientSet) {
      try {
        res.write(payload);
      } catch (_err) {
        clientSet.delete(res);
      }
    }
  }
}

function clearRoomTimers(room) {
  if (room.countdownTimer) {
    clearTimeout(room.countdownTimer);
    room.countdownTimer = null;
  }
  if (room.roundTimer) {
    clearTimeout(room.roundTimer);
    room.roundTimer = null;
  }
}

function endRoomRound(room) {
  if (room.status !== "playing") return;
  clearRoomTimers(room);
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

  // Award a session win when 2+ players competed and someone scored
  if (ranked.length >= 2 && winnerIds.length > 0) {
    for (const winnerId of winnerIds) {
      const player = room.players.get(winnerId);
      if (player) {
        player.wins += 1;
      }
    }
  }

  broadcastRoom(room);
}

function startRoomRound(room) {
  clearRoomTimers(room);

  const generated = WordHuntSolver.generateBoard(room.difficulty);
  room.roundNumber += 1;
  room.board = generated.board;
  room.solution = generated.words;
  room.totalBoardWords = generated.words.size;
  room.winnerIds = [];

  for (const player of room.players.values()) {
    player.score = 0;
    player.words = [];
    player.wordSet = new Set();
    player.finishedEarly = false;
    player.lastScoreAt = 0;
  }

  const now = Date.now();
  room.status = "countdown";
  room.countdownEndsAt = now + COUNTDOWN_MS;
  room.roundStartedAt = null;
  room.roundEndsAt = null;

  broadcastRoom(room);

  room.countdownTimer = setTimeout(() => {
    room.countdownTimer = null;
    if (!rooms.has(room.code) || room.status !== "countdown") return;

    const startTime = Date.now();
    room.status = "playing";
    room.countdownEndsAt = null;
    room.roundStartedAt = startTime;
    room.roundEndsAt = startTime + room.durationSeconds * 1000;

    broadcastRoom(room);

    room.roundTimer = setTimeout(() => {
      room.roundTimer = null;
      endRoomRound(room);
    }, room.durationSeconds * 1000);
  }, COUNTDOWN_MS);
}

function checkAllPlayersFinished(room) {
  if (room.status !== "playing" || room.players.size === 0) return;

  let activeCount = 0;
  for (const player of room.players.values()) {
    if (player.connected && !player.finishedEarly) {
      activeCount += 1;
    }
  }

  // Also check if nobody is connected or everyone finished early
  let unfinishedTotal = 0;
  for (const player of room.players.values()) {
    if (!player.finishedEarly) {
      unfinishedTotal += 1;
    }
  }

  if (unfinishedTotal === 0 || (activeCount === 0 && room.players.size > 0)) {
    // Only auto-end if at least one player explicitly finished early
    let anyFinishedEarly = false;
    for (const player of room.players.values()) {
      if (player.finishedEarly) {
        anyFinishedEarly = true;
        break;
      }
    }
    if (anyFinishedEarly) {
      endRoomRound(room);
    }
  }
}

function removePlayerFromRoom(room, playerId) {
  if (!room.players.has(playerId)) return;

  room.players.delete(playerId);

  const clientSet = room.sseClients.get(playerId);
  if (clientSet) {
    for (const res of clientSet) {
      try {
        res.end();
      } catch (_err) {
        // Ignore close errors
      }
    }
    room.sseClients.delete(playerId);
  }

  if (room.players.size === 0) {
    clearRoomTimers(room);
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === playerId) {
    // Reassign host to the earliest-joined connected player (or earliest player overall)
    const remaining = Array.from(room.players.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    const connectedCandidate = remaining.find((p) => p.connected);
    room.hostId = (connectedCandidate || remaining[0]).id;
  }

  broadcastRoom(room);
  checkAllPlayersFinished(room);
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request payload too large."), { statusCode: 413 }));
        req.destroy();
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

function serveStaticFile(req, res, pathname) {
  let targetPath = pathname === "/" ? "/index.html" : pathname;
  try {
    targetPath = decodeURIComponent(targetPath);
  } catch (_err) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bad Request");
    return;
  }

  const resolvedPath = path.resolve(ROOT_DIR, "." + targetPath);
  if (!resolvedPath.startsWith(ROOT_DIR + path.sep) && resolvedPath !== ROOT_DIR) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  // Don't serve server.js or hidden files
  const rel = path.relative(ROOT_DIR, resolvedPath);
  if (rel === "server.js" || rel.split(path.sep).some((seg) => seg.startsWith("."))) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  fs.stat(resolvedPath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(resolvedPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";

    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": stats.size,
      "Cache-Control": ext === ".txt" ? "public, max-age=3600" : "no-cache"
    });

    if (req.method === "HEAD") {
      res.end();
      return;
    }

    const stream = fs.createReadStream(resolvedPath);
    stream.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      res.end();
    });
    stream.pipe(res);
  });
}

async function handleApiRequest(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;

  // Health check
  if (req.method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      dictionarySize,
      activeRooms: rooms.size,
      transport: "sse",
      storage: "memory",
      serverNow: Date.now()
    });
    return;
  }

  // Create a room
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

    const code = generateRoomCode();
    const playerId = generateId();
    const now = Date.now();

    const player = {
      id: playerId,
      name,
      score: 0,
      words: [],
      wordSet: new Set(),
      finishedEarly: false,
      lastScoreAt: 0,
      wins: 0,
      connected: true,
      joinedAt: now
    };

    const room = {
      code,
      hostId: playerId,
      difficulty,
      durationSeconds,
      status: "lobby",
      roundNumber: 0,
      board: null,
      solution: null,
      totalBoardWords: 0,
      countdownEndsAt: null,
      roundStartedAt: null,
      roundEndsAt: null,
      countdownTimer: null,
      roundTimer: null,
      winnerIds: [],
      players: new Map([[playerId, player]]),
      sseClients: new Map(),
      lastActivityAt: now
    };

    rooms.set(code, room);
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
  const room = rooms.get(code);

  if (!room) {
    sendJson(res, 404, { error: `Room "${code}" was not found. Check the code or create a new room.` });
    return;
  }

  // Polling state snapshot: GET /api/rooms/:code/state?playerId=...
  if (req.method === "GET" && action === "state") {
    const playerId = parsedUrl.searchParams.get("playerId") || "";
    const player = room.players.get(playerId);
    if (!player) {
      sendJson(res, 404, { error: "Player is not in this room." });
      return;
    }
    sendJson(res, 200, { room: serializeRoom(room, playerId) });
    return;
  }

  // SSE event stream: GET /api/rooms/:code/events?playerId=...
  if (req.method === "GET" && action === "events") {
    const playerId = parsedUrl.searchParams.get("playerId") || "";
    const player = room.players.get(playerId);
    if (!player) {
      sendJson(res, 404, { error: "Player is not in this room." });
      return;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    res.write("\n");

    let clientSet = room.sseClients.get(playerId);
    if (!clientSet) {
      clientSet = new Set();
      room.sseClients.set(playerId, clientSet);
    }
    clientSet.add(res);

    const wasConnected = player.connected;
    player.connected = true;
    room.lastActivityAt = Date.now();

    // Send initial state immediately to this connection
    res.write(`event: state\ndata: ${JSON.stringify(serializeRoom(room, playerId))}\n\n`);
    if (!wasConnected) {
      broadcastRoom(room);
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch (_err) {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(keepAlive);
      const set = room.sseClients.get(playerId);
      if (set) {
        set.delete(res);
        if (set.size === 0) {
          room.sseClients.delete(playerId);
          const p = room.players.get(playerId);
          if (p) {
            p.connected = false;
            broadcastRoom(room);
          }
        }
      }
    });
    return;
  }

  // Join room (or reconnect existing player): POST /api/rooms/:code/join
  if (req.method === "POST" && action === "join") {
    const body = await readJsonBody(req);
    const existingId = typeof body.playerId === "string" ? body.playerId.trim() : "";

    if (existingId && room.players.has(existingId)) {
      const existingPlayer = room.players.get(existingId);
      const updatedName = sanitizeName(body.name);
      if (updatedName) {
        existingPlayer.name = updatedName;
      }
      existingPlayer.connected = true;
      broadcastRoom(room);
      sendJson(res, 200, {
        playerId: existingId,
        room: serializeRoom(room, existingId)
      });
      return;
    }

    const name = sanitizeName(body.name);
    if (!name) {
      sendJson(res, 400, { error: "Please enter a display name (1–20 characters)." });
      return;
    }

    if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
      sendJson(res, 409, { error: `This room is full (max ${MAX_PLAYERS_PER_ROOM} players).` });
      return;
    }

    const playerId = generateId();
    const player = {
      id: playerId,
      name,
      score: 0,
      words: [],
      wordSet: new Set(),
      finishedEarly: false,
      lastScoreAt: 0,
      wins: 0,
      connected: true,
      joinedAt: Date.now()
    };

    room.players.set(playerId, player);
    broadcastRoom(room);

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

    broadcastRoom(room);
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

    startRoomRound(room);
    sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
    return;
  }

  // Submit word: POST /api/rooms/:code/word
  if (req.method === "POST" && action === "word") {
    const body = await readJsonBody(req);
    const player = room.players.get(body.playerId);
    if (!player) {
      sendJson(res, 404, { error: "Player is not in this room." });
      return;
    }

    if (room.status !== "playing") {
      sendJson(res, 200, {
        accepted: false,
        reason: "round_not_active",
        message: "The round is not active."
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

    if (!room.solution || !room.solution.has(word)) {
      sendJson(res, 200, {
        accepted: false,
        reason: "not_on_board",
        message: `"${word.toUpperCase()}" is not on this board.`
      });
      return;
    }

    if (player.wordSet.has(word)) {
      sendJson(res, 200, {
        accepted: false,
        reason: "already_found",
        message: `"${word.toUpperCase()}" was already found.`
      });
      return;
    }

    const points = WordHuntSolver.scoreWord(word);
    player.wordSet.add(word);
    player.words.push(word);
    player.score += points;
    player.lastScoreAt = Date.now();

    broadcastRoom(room);

    sendJson(res, 200, {
      accepted: true,
      word,
      points,
      score: player.score,
      wordCount: player.words.length
    });
    return;
  }

  // Finish early: POST /api/rooms/:code/finish
  if (req.method === "POST" && action === "finish") {
    const body = await readJsonBody(req);
    const player = room.players.get(body.playerId);
    if (!player) {
      sendJson(res, 404, { error: "Player is not in this room." });
      return;
    }
    if (room.status !== "playing") {
      sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
      return;
    }

    player.finishedEarly = true;
    broadcastRoom(room);
    checkAllPlayersFinished(room);

    sendJson(res, 200, { room: serializeRoom(room, body.playerId) });
    return;
  }

  // Leave room: POST /api/rooms/:code/leave
  if (req.method === "POST" && action === "leave") {
    const body = await readJsonBody(req);
    removePlayerFromRoom(room, body.playerId);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 405, { error: "Method not allowed." });
}

// Periodically clean up inactive rooms
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const hasOpenStreams = room.sseClients.size > 0;
    if (!hasOpenStreams && now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
      clearRoomTimers(room);
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000);
cleanupInterval.unref();

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (parsedUrl.pathname.startsWith("/api/")) {
      await handleApiRequest(req, res, parsedUrl);
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    serveStaticFile(req, res, parsedUrl.pathname);
  } catch (err) {
    const statusCode = err && err.statusCode ? err.statusCode : 500;
    if (!res.headersSent) {
      sendJson(res, statusCode, { error: err.message || "Internal server error." });
    }
  }
});

const onListening = () => {
  console.log(
    `Word Hunt server ready (loaded ${dictionarySize.toLocaleString()} words) -> http://localhost:${DEFAULT_PORT}`
  );
};

if (HOST) {
  server.listen(DEFAULT_PORT, HOST, onListening);
} else {
  server.listen(DEFAULT_PORT, onListening);
}
