/**
 * game.js
 * Controls Solo and "Compete with Friends" multiplayer modes,
 * player input, synchronized countdown timer, live standings,
 * found words list, results screen, and grid path highlighting.
 */

(function () {
  "use strict";

  const ROUND_SECONDS = 180; // Default 3-minute solo round
  const THEME_STORAGE_KEY = "word-hunt-theme";
  const PLAYER_NAME_STORAGE_KEY = "word-hunt-player-name";
  const ROOM_SESSION_STORAGE_KEY = "word-hunt-room-session";

  // DOM elements — Header & Mode controls
  const statusBanner = document.getElementById("status-banner");
  const modeButtons = Array.from(document.querySelectorAll(".mode-btn"));
  const soloDifficultyGroup = document.getElementById("solo-difficulty-group");
  const soloTimerGroup = document.getElementById("solo-timer-group");
  const soloActionButtons = document.getElementById("solo-action-buttons");
  const diffButtons = Array.from(document.querySelectorAll(".diff-btn"));
  const soloTimeButtons = Array.from(document.querySelectorAll(".solo-time-btn"));
  const themeButtons = Array.from(document.querySelectorAll(".theme-btn"));
  const newGameBtn = document.getElementById("new-game-btn");
  const giveUpBtn = document.getElementById("give-up-btn");

  // DOM elements — Friends setup panel (View 1)
  const friendsSetupPanel = document.getElementById("friends-setup-panel");
  const backToSoloBtn = document.getElementById("back-to-solo-btn");
  const playerNameInput = document.getElementById("player-name-input");
  const roomDiffButtons = Array.from(document.querySelectorAll(".room-diff-btn"));
  const roomTimeButtons = Array.from(document.querySelectorAll(".room-time-btn"));
  const createRoomBtn = document.getElementById("create-room-btn");
  const joinRoomForm = document.getElementById("join-room-form");
  const roomCodeInput = document.getElementById("room-code-input");
  const joinRoomBtn = document.getElementById("join-room-btn");
  const friendsSetupMessage = document.getElementById("friends-setup-message");

  // DOM elements — Friends waiting lobby (View 2)
  const friendsLobbyPanel = document.getElementById("friends-lobby-panel");
  const lobbyLeaveBtn = document.getElementById("lobby-leave-btn");
  const lobbyCodeDisplay = document.getElementById("lobby-code-display");
  const lobbyCopyCodeBtn = document.getElementById("lobby-copy-code-btn");
  const lobbyCopyLinkBtn = document.getElementById("lobby-copy-link-btn");
  const lobbyPlayerCount = document.getElementById("lobby-player-count");
  const lobbyPlayersList = document.getElementById("lobby-players-list");
  const lobbyWaitBanner = document.getElementById("lobby-wait-banner");
  const lobbyHostNote = document.getElementById("lobby-host-note");
  const lobbyRoleHint = document.getElementById("lobby-role-hint");
  const lobbyStartBtn = document.getElementById("lobby-start-btn");

  // DOM elements — Active match room bar (View 3)
  const friendsRoomBar = document.getElementById("friends-room-bar");
  const roomCodeDisplay = document.getElementById("room-code-display");
  const roomStatusPill = document.getElementById("room-status-pill");
  const roomPlayerCount = document.getElementById("room-player-count");
  const copyCodeBtn = document.getElementById("copy-code-btn");
  const copyLinkBtn = document.getElementById("copy-link-btn");
  const leaveRoomBtn = document.getElementById("leave-room-btn");
  const lobbyDiffButtons = Array.from(document.querySelectorAll(".lobby-diff-btn, .match-diff-btn"));
  const lobbyTimeButtons = Array.from(document.querySelectorAll(".lobby-time-btn, .match-time-btn"));
  const roomRoleHint = document.getElementById("room-role-hint");
  const roomStartBtn = document.getElementById("room-start-btn");
  const roomFinishBtn = document.getElementById("room-finish-btn");

  // DOM elements — Playable arena, Stats, Board & Play panel
  const gameArena = document.getElementById("game-arena");
  const timerBox = document.querySelector(".timer-box");
  const timerDisplay = document.getElementById("timer-display");
  const scoreDisplay = document.getElementById("score-display");
  const foundCountDisplay = document.getElementById("found-count-display");

  const boardGrid = document.getElementById("board-grid");
  const pathSvg = document.getElementById("path-svg");
  const pathHint = document.getElementById("path-hint");
  const boardOverlay = document.getElementById("board-overlay");
  const boardOverlayKicker = document.getElementById("board-overlay-kicker");
  const boardOverlayTitle = document.getElementById("board-overlay-title");
  const boardOverlaySub = document.getElementById("board-overlay-sub");

  const wordForm = document.getElementById("word-form");
  const wordInput = document.getElementById("word-input");
  const submitWordBtn = document.getElementById("submit-word-btn");
  const feedbackMessage = document.getElementById("feedback-message");

  const roomLeaderboardSection = document.getElementById("room-leaderboard-section");
  const roomRoundBadge = document.getElementById("room-round-badge");
  const roomLeaderboardList = document.getElementById("room-leaderboard-list");

  const boardDifficultyBadge = document.getElementById("board-difficulty-badge");
  const foundWordsList = document.getElementById("found-words-list");

  // DOM elements — Results
  const resultsSection = document.getElementById("results-section");
  const roomPodium = document.getElementById("room-podium");
  const roomWinnerHeadline = document.getElementById("room-winner-headline");
  const podiumRematchBtn = document.getElementById("podium-rematch-btn");
  const roomStandingsTable = document.getElementById("room-standings-table");
  const resultsTitle = document.getElementById("results-title");
  const resultsSummary = document.getElementById("results-summary");
  const resultsFilters = document.getElementById("results-filters");
  const filterButtons = Array.from(document.querySelectorAll(".filter-btn"));
  const resultsList = document.getElementById("results-list");

  // Shared game state
  let mode = "solo"; // "solo" | "friends"
  let isDictionaryReady = false;
  let isGeneratingBoard = false;
  let gameActive = false;

  let selectedDifficulty = "easy";
  let activeSoloDifficulty = "easy";
  let selectedSoloDuration = ROUND_SECONDS;
  let currentBoard = WordHuntSolver.SAMPLE_BOARD.slice();
  let boardSolution = new Map();
  let foundWords = [];
  let foundWordSet = new Set();
  let score = 0;

  let timeLeft = ROUND_SECONDS;
  let timerIntervalId = null;
  let activeHighlightPath = null;

  // Multiplayer room state
  let roomCreateDifficulty = "easy";
  let roomCreateDuration = 180;
  let activeRoom = null;
  let myPlayerId = null;
  let roomEventSource = null;
  let roomPollIntervalId = null;
  let roomPollInFlight = false;
  let roomTransport = "sse"; // "sse" (Node server) | "poll" (Vercel serverless)
  let roomClockIntervalId = null;
  let serverClockOffset = 0; // serverNow - Date.now()
  let lastRenderedRoomKey = "";
  let lastFinishedRoomKey = "";
  let currentResultsFilter = "all";
  let isMultiplayerAvailable = null; // null = unknown, true/false after check

  /* --------------------------------------------------------------------------
   * Theme
   * ------------------------------------------------------------------------ */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    themeButtons.forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.themeChoice === theme));
    });
  }

  function initTheme() {
    const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const theme = savedTheme === "light" || savedTheme === "dark"
      ? savedTheme
      : systemTheme.matches ? "dark" : "light";

    applyTheme(theme);

    themeButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const selectedTheme = button.dataset.themeChoice;
        if (selectedTheme !== "light" && selectedTheme !== "dark") {
          throw new Error(`Unknown theme: ${selectedTheme}`);
        }
        localStorage.setItem(THEME_STORAGE_KEY, selectedTheme);
        applyTheme(selectedTheme);
      });
    });

    systemTheme.addEventListener("change", (event) => {
      if (!localStorage.getItem(THEME_STORAGE_KEY)) {
        applyTheme(event.matches ? "dark" : "light");
      }
    });
  }

  /* --------------------------------------------------------------------------
   * Formatting & UI helpers
   * ------------------------------------------------------------------------ */

  function formatTime(seconds) {
    const safe = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function drawPathLine(highlightPath) {
    pathSvg.innerHTML = "";
    if (!Array.isArray(highlightPath) || highlightPath.length < 2) return;

    const gridWidth = boardGrid.clientWidth;
    const gridHeight = boardGrid.clientHeight;
    if (!gridWidth || !gridHeight) return;

    pathSvg.setAttribute("viewBox", `0 0 ${gridWidth} ${gridHeight}`);

    const tiles = boardGrid.children;
    const points = highlightPath.map((cellIndex) => {
      const tile = tiles[cellIndex];
      const cx = tile.offsetLeft + tile.offsetWidth / 2;
      const cy = tile.offsetTop + tile.offsetHeight / 2;
      return `${cx},${cy}`;
    });

    const ns = "http://www.w3.org/2000/svg";
    const pathLine = document.createElementNS(ns, "polyline");
    pathLine.setAttribute("points", points.join(" "));
    pathLine.setAttribute("fill", "none");
    pathLine.setAttribute("stroke", "var(--route)");
    pathLine.setAttribute("stroke-width", "7");
    pathLine.setAttribute("stroke-linecap", "round");
    pathLine.setAttribute("stroke-linejoin", "round");

    pathSvg.appendChild(pathLine);
  }

  function renderBoard(board, highlightPath = null) {
    activeHighlightPath = Array.isArray(highlightPath) ? highlightPath : null;
    boardGrid.innerHTML = "";

    const stepByCell = new Map();
    if (activeHighlightPath) {
      activeHighlightPath.forEach((cellIndex, stepIdx) => {
        stepByCell.set(cellIndex, stepIdx + 1);
      });
    }

    for (let i = 0; i < WordHuntSolver.TOTAL_CELLS; i++) {
      const tile = document.createElement("div");
      tile.className = "tile";
      tile.setAttribute("role", "listitem");
      tile.dataset.index = String(i);

      const letterSpan = document.createElement("span");
      letterSpan.className = "tile-letter";
      letterSpan.textContent = (board[i] || "?").toUpperCase();
      tile.appendChild(letterSpan);

      if (stepByCell.has(i)) {
        const stepNumber = stepByCell.get(i);
        tile.classList.add("highlighted");
        if (stepNumber === 1) {
          tile.classList.add("highlighted-start");
        }

        const stepBadge = document.createElement("span");
        stepBadge.className = "tile-step";
        stepBadge.textContent = String(stepNumber);
        tile.appendChild(stepBadge);
      }

      boardGrid.appendChild(tile);
    }

    drawPathLine(activeHighlightPath);
  }

  function showBoardOverlay(kicker, title, sub, isCountdownNum = false) {
    boardOverlayKicker.textContent = kicker;
    boardOverlayTitle.textContent = title;
    boardOverlayTitle.classList.toggle("countdown-num", isCountdownNum);
    boardOverlaySub.textContent = sub;
    boardOverlay.classList.remove("hidden");
  }

  function hideBoardOverlay() {
    boardOverlay.classList.add("hidden");
  }

  function updateTimerDisplay() {
    timerDisplay.textContent = formatTime(timeLeft);
    const isWarning = gameActive && timeLeft <= 15 && timeLeft > 0;
    timerBox.classList.toggle("warning", isWarning);
  }

  function updateScoreDisplay() {
    scoreDisplay.textContent = String(score);
    foundCountDisplay.textContent = String(foundWords.length);
  }

  function setFeedback(text, type = "") {
    feedbackMessage.textContent = text;
    feedbackMessage.className = type ? `feedback-message ${type}` : "feedback-message";
  }

  function setSetupMessage(text, type = "") {
    friendsSetupMessage.textContent = text;
    friendsSetupMessage.className = type ? `feedback-message ${type}` : "feedback-message";
  }

  function renderFoundWords() {
    foundWordsList.innerHTML = "";

    if (foundWords.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-note";
      empty.textContent = "No words found yet.";
      foundWordsList.appendChild(empty);
      return;
    }

    for (let i = foundWords.length - 1; i >= 0; i--) {
      const word = foundWords[i];
      const pts = WordHuntSolver.scoreWord(word);

      const item = document.createElement("li");
      item.className = "found-word-item";

      const wordSpan = document.createElement("span");
      wordSpan.textContent = word.toUpperCase();

      const ptsSpan = document.createElement("span");
      ptsSpan.className = "found-word-pts";
      ptsSpan.textContent = `+${pts}`;

      item.appendChild(wordSpan);
      item.appendChild(ptsSpan);
      foundWordsList.appendChild(item);
    }
  }

  function stopTimer() {
    if (timerIntervalId !== null) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
    }
  }

  function stopRoomClock() {
    if (roomClockIntervalId !== null) {
      clearInterval(roomClockIntervalId);
      roomClockIntervalId = null;
    }
  }

  function setInputEnabled(enabled) {
    wordInput.disabled = !enabled;
    submitWordBtn.disabled = !enabled;
  }

  function showStatusBanner(text, kind) {
    statusBanner.textContent = text;
    statusBanner.className = `status-banner ${kind}`;
  }

  function hideStatusBanner() {
    statusBanner.className = "status-banner hidden";
    statusBanner.textContent = "";
  }

  async function copyTextWithFeedback(text, button, defaultLabel) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "absolute";
        helper.style.left = "-9999px";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        document.body.removeChild(helper);
      }
      button.textContent = "Copied!";
      setTimeout(() => {
        button.textContent = defaultLabel;
      }, 1500);
    } catch (_err) {
      button.textContent = "Copy failed";
      setTimeout(() => {
        button.textContent = defaultLabel;
      }, 1500);
    }
  }

  /* --------------------------------------------------------------------------
   * Solo Mode
   * ------------------------------------------------------------------------ */

  function startNewGame() {
    if (mode !== "solo" || !isDictionaryReady || isGeneratingBoard) return;

    isGeneratingBoard = true;
    stopTimer();
    gameActive = false;
    setInputEnabled(false);
    giveUpBtn.disabled = true;
    newGameBtn.disabled = true;

    showStatusBanner(`Preparing a ${selectedDifficulty} board…`, "loading");

    setTimeout(() => {
      try {
        const result = WordHuntSolver.generateBoard(selectedDifficulty);

        activeSoloDifficulty = selectedDifficulty;
        currentBoard = result.board;
        boardSolution = result.words;

        timeLeft = selectedSoloDuration;
        score = 0;
        foundWords = [];
        foundWordSet = new Set();
        gameActive = true;

        hideStatusBanner();
        hideBoardOverlay();
        resultsSection.classList.add("hidden");
        roomPodium.classList.add("hidden");
        resultsFilters.classList.add("hidden");
        resultsList.innerHTML = "";
        wordInput.value = "";
        setFeedback("");

        boardDifficultyBadge.textContent = `${selectedDifficulty} (${boardSolution.size} words)`;
        boardDifficultyBadge.classList.remove("hidden");

        pathHint.textContent = "Connect touching letters (including diagonals). Minimum 3 letters.";

        renderBoard(currentBoard);
        renderFoundWords();
        updateScoreDisplay();
        updateTimerDisplay();

        setInputEnabled(true);
        giveUpBtn.disabled = false;
        newGameBtn.disabled = false;
        wordInput.focus();

        timerIntervalId = setInterval(() => {
          timeLeft -= 1;
          if (timeLeft <= 0) {
            timeLeft = 0;
            updateTimerDisplay();
            endSoloGame("time");
          } else {
            updateTimerDisplay();
          }
        }, 1000);
      } catch (err) {
        showStatusBanner(`Could not prepare board: ${err.message}`, "error");
        newGameBtn.disabled = false;
      } finally {
        isGeneratingBoard = false;
      }
    }, 20);
  }

  function renderWordResultsList(allWords, friendWordMap = null) {
    resultsList.innerHTML = "";

    let renderedCount = 0;
    for (const word of allWords) {
      const wasFoundByMe = foundWordSet.has(word);
      const otherFinders = friendWordMap ? (friendWordMap.get(word) || []) : [];
      const foundByOthers = otherFinders.length > 0;

      if (friendWordMap) {
        if (currentResultsFilter === "you" && !wasFoundByMe) continue;
        if (currentResultsFilter === "others" && !foundByOthers) continue;
        if (currentResultsFilter === "missed" && (wasFoundByMe || foundByOthers)) continue;
      }

      renderedCount += 1;
      const pts = WordHuntSolver.scoreWord(word);

      const btn = document.createElement("button");
      btn.type = "button";
      let stateClass = "missed";
      if (wasFoundByMe) {
        stateClass = "found";
      } else if (foundByOthers) {
        stateClass = "others-found";
      }
      btn.className = `result-word-btn ${stateClass}`;
      btn.dataset.word = word;

      const textSpan = document.createElement("span");
      textSpan.textContent = `${word.toUpperCase()} (+${pts})`;

      const tagSpan = document.createElement("span");
      tagSpan.className = "result-tag";
      if (friendWordMap) {
        if (wasFoundByMe && foundByOthers) {
          tagSpan.textContent = `You + ${otherFinders.length}`;
        } else if (wasFoundByMe) {
          tagSpan.textContent = "Only You";
        } else if (foundByOthers) {
          tagSpan.textContent = otherFinders.length === 1
            ? otherFinders[0]
            : `${otherFinders.length} friends`;
        } else {
          tagSpan.textContent = "Missed";
        }
        if (foundByOthers) {
          btn.title = `Found by: ${otherFinders.join(", ")}`;
        }
      } else {
        tagSpan.textContent = wasFoundByMe ? "Found" : "Missed";
      }

      btn.appendChild(textSpan);
      btn.appendChild(tagSpan);

      btn.addEventListener("click", () => {
        const prev = resultsList.querySelector(".result-word-btn.selected");
        if (prev) prev.classList.remove("selected");
        btn.classList.add("selected");

        const path = boardSolution.get(word);
        renderBoard(currentBoard, path);

        let extra = "";
        if (friendWordMap) {
          const allFinders = [];
          if (wasFoundByMe) allFinders.push("You");
          otherFinders.forEach((n) => allFinders.push(n));
          extra = allFinders.length > 0
            ? ` · Found by ${allFinders.join(", ")}`
            : " · Missed by all";
        }
        pathHint.textContent =
          `Path for "${word.toUpperCase()}" (${word.length} letters, +${pts} ${pts === 1 ? "pt" : "pts"})${extra}`;
      });

      resultsList.appendChild(btn);
    }

    if (renderedCount === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-note";
      empty.textContent = "No words match this filter.";
      resultsList.appendChild(empty);
    }
  }

  function endSoloGame(reason) {
    stopTimer();
    gameActive = false;
    setInputEnabled(false);
    giveUpBtn.disabled = true;
    updateTimerDisplay();

    roomPodium.classList.add("hidden");
    resultsFilters.classList.add("hidden");

    if (reason === "time") {
      resultsTitle.textContent = "Time's Up!";
      setFeedback("Time is up! Check the full word list below.", "warning");
    } else {
      resultsTitle.textContent = "Round Ended";
      setFeedback("You gave up. Check the full word list below.", "warning");
    }

    const allWords = Array.from(boardSolution.keys()).sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length;
      return a.localeCompare(b);
    });

    resultsSummary.textContent = `You found ${foundWords.length} of ${allWords.length} words.`;

    renderWordResultsList(allWords, null);
    resultsSection.classList.remove("hidden");
  }

  /* --------------------------------------------------------------------------
   * Multiplayer API & Room Management
   * ------------------------------------------------------------------------ */

  async function apiRequest(url, options = {}) {
    const response = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options
    });

    let data = {};
    try {
      data = await response.json();
    } catch (_err) {
      data = {};
    }

    if (!response.ok) {
      throw new Error(data.error || `Server error (HTTP ${response.status}).`);
    }
    return data;
  }

  async function checkMultiplayerBackend() {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch("/api/health", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.ok) {
            isMultiplayerAvailable = true;
            roomTransport = data.transport === "poll" ? "poll" : "sse";
            if (typeof data.serverNow === "number") {
              serverClockOffset = data.serverNow - Date.now();
            }
            return true;
          }
        }
      } catch (_err) {
        // Retry once briefly in case the server is restarting
      }
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    isMultiplayerAvailable = false;
    return false;
  }

  async function refreshMultiplayerAvailability() {
    if (mode !== "friends" || activeRoom) return false;
    const available = await checkMultiplayerBackend();
    if (available) {
      createRoomBtn.disabled = false;
      joinRoomBtn.disabled = false;
      if (friendsSetupMessage.classList.contains("error")) {
        setSetupMessage("");
      }
    } else {
      setSetupMessage(
        "Multiplayer server not detected. Start the app with `node server.js` to compete with friends.",
        "error"
      );
    }
    return available;
  }

  function saveRoomSession(code, playerId, name) {
    try {
      sessionStorage.setItem(
        ROOM_SESSION_STORAGE_KEY,
        JSON.stringify({ code, playerId, name })
      );
    } catch (_err) {
      // Ignore storage errors
    }
  }

  function loadRoomSession() {
    try {
      const raw = sessionStorage.getItem(ROOM_SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.code && parsed.playerId) return parsed;
    } catch (_err) {
      // Ignore
    }
    return null;
  }

  function clearRoomSession() {
    try {
      sessionStorage.removeItem(ROOM_SESSION_STORAGE_KEY);
    } catch (_err) {
      // Ignore
    }
  }

  function updateUrlRoomParam(code) {
    try {
      const url = new URL(window.location.href);
      if (code) {
        url.searchParams.set("room", code);
      } else {
        url.searchParams.delete("room");
      }
      window.history.replaceState({}, "", url.toString());
    } catch (_err) {
      // Ignore URL update errors
    }
  }

  function closeRoomStream() {
    if (roomEventSource) {
      roomEventSource.close();
      roomEventSource = null;
    }
    if (roomPollIntervalId !== null) {
      clearInterval(roomPollIntervalId);
      roomPollIntervalId = null;
    }
    roomPollInFlight = false;
  }

  async function pollRoomStateOnce(code, playerId) {
    if (roomPollInFlight || !activeRoom || activeRoom.code !== code || myPlayerId !== playerId) return;
    roomPollInFlight = true;
    try {
      const url = `/api/rooms/${encodeURIComponent(code)}/state?playerId=${encodeURIComponent(playerId)}`;
      const data = await apiRequest(url, { cache: "no-store" });
      if (data && data.room && activeRoom && activeRoom.code === code) {
        applyRoomState(data.room);
      }
    } catch (_err) {
      if (activeRoom && mode === "friends") {
        roomStatusPill.textContent = "Reconnecting…";
      }
    } finally {
      roomPollInFlight = false;
    }
  }

  function startRoomPolling(code, playerId) {
    closeRoomStream();
    roomPollIntervalId = setInterval(() => {
      pollRoomStateOnce(code, playerId);
    }, 900);
  }

  function connectRoomStream(code, playerId) {
    closeRoomStream();

    if (roomTransport === "poll" || typeof EventSource === "undefined") {
      startRoomPolling(code, playerId);
      return;
    }

    const url = `/api/rooms/${encodeURIComponent(code)}/events?playerId=${encodeURIComponent(playerId)}`;
    const es = new EventSource(url);
    roomEventSource = es;
    let sseErrorCount = 0;

    es.addEventListener("state", (event) => {
      sseErrorCount = 0;
      try {
        const roomData = JSON.parse(event.data);
        applyRoomState(roomData);
      } catch (_err) {
        // Ignore malformed event
      }
    });

    es.onerror = () => {
      sseErrorCount += 1;
      if (activeRoom && mode === "friends") {
        roomStatusPill.textContent = "Reconnecting…";
      }
      if (sseErrorCount >= 3 && activeRoom && activeRoom.code === code) {
        // Gracefully fall back to polling if SSE is blocked or unsupported
        startRoomPolling(code, playerId);
      }
    };
  }

  function renderLobbyPlayers(room) {
    lobbyPlayersList.innerHTML = "";
    const count = room.players.length;
    lobbyPlayerCount.textContent = `${count} ${count === 1 ? "player" : "players"}`;

    for (const player of room.players) {
      const item = document.createElement("li");
      item.className = "lobby-player-item";
      if (player.id === myPlayerId) {
        item.classList.add("is-me");
      }

      const left = document.createElement("div");
      left.className = "leaderboard-player";

      const nameSpan = document.createElement("span");
      nameSpan.className = "leaderboard-name";
      nameSpan.textContent = player.name;

      const tagsWrap = document.createElement("span");
      tagsWrap.className = "leaderboard-tags";

      if (player.id === myPlayerId) {
        const youTag = document.createElement("span");
        youTag.className = "mini-tag";
        youTag.textContent = "You";
        tagsWrap.appendChild(youTag);
      }
      if (player.isHost) {
        const hostTag = document.createElement("span");
        hostTag.className = "mini-tag tag-host";
        hostTag.textContent = "Host";
        tagsWrap.appendChild(hostTag);
      }
      if (player.wins > 0) {
        const winTag = document.createElement("span");
        winTag.className = "mini-tag";
        winTag.textContent = `${player.wins}W`;
        tagsWrap.appendChild(winTag);
      }

      left.appendChild(nameSpan);
      left.appendChild(tagsWrap);

      const statusTag = document.createElement("span");
      statusTag.className = player.connected ? "mini-tag tag-done" : "mini-tag tag-offline";
      statusTag.textContent = player.connected ? "Ready" : "Offline";

      item.appendChild(left);
      item.appendChild(statusTag);
      lobbyPlayersList.appendChild(item);
    }

    if (count < 2) {
      lobbyWaitBanner.classList.remove("ready");
      lobbyWaitBanner.textContent =
        `Waiting for another person to join… Share room code ${room.code} or the invite link.`;
    } else {
      lobbyWaitBanner.classList.add("ready");
      lobbyWaitBanner.textContent =
        `${count} players in the room — ready to compete!`;
    }
  }

  function renderRoomLeaderboard(room) {
    roomLeaderboardList.innerHTML = "";

    const roundLabel = room.roundNumber > 0 ? `Round ${room.roundNumber}` : "Lobby";
    roomRoundBadge.textContent = roundLabel;

    for (const player of room.players) {
      const item = document.createElement("li");
      item.className = "leaderboard-item";
      if (player.id === myPlayerId) {
        item.classList.add("is-me");
      }

      const left = document.createElement("div");
      left.className = "leaderboard-player";

      const rankSpan = document.createElement("span");
      rankSpan.className = "leaderboard-rank";
      rankSpan.textContent = room.status === "lobby" ? "•" : `#${player.rank}`;

      const nameSpan = document.createElement("span");
      nameSpan.className = "leaderboard-name";
      nameSpan.textContent = player.name;

      const tagsWrap = document.createElement("span");
      tagsWrap.className = "leaderboard-tags";

      if (player.id === myPlayerId) {
        const youTag = document.createElement("span");
        youTag.className = "mini-tag";
        youTag.textContent = "You";
        tagsWrap.appendChild(youTag);
      }
      if (player.isHost) {
        const hostTag = document.createElement("span");
        hostTag.className = "mini-tag tag-host";
        hostTag.textContent = "Host";
        tagsWrap.appendChild(hostTag);
      }
      if (player.wins > 0) {
        const winTag = document.createElement("span");
        winTag.className = "mini-tag";
        winTag.textContent = `${player.wins}W`;
        tagsWrap.appendChild(winTag);
      }
      if (room.status === "playing" && player.finishedEarly) {
        const doneTag = document.createElement("span");
        doneTag.className = "mini-tag tag-done";
        doneTag.textContent = "Done";
        tagsWrap.appendChild(doneTag);
      }
      if (!player.connected) {
        const offTag = document.createElement("span");
        offTag.className = "mini-tag tag-offline";
        offTag.textContent = "Offline";
        tagsWrap.appendChild(offTag);
      }

      left.appendChild(rankSpan);
      left.appendChild(nameSpan);
      left.appendChild(tagsWrap);

      const metrics = document.createElement("div");
      metrics.className = "leaderboard-metrics";

      const wordsSpan = document.createElement("span");
      wordsSpan.className = "leaderboard-words";
      wordsSpan.textContent = `${player.wordCount} ${player.wordCount === 1 ? "word" : "words"}`;

      const scoreSpan = document.createElement("span");
      scoreSpan.className = "leaderboard-score";
      scoreSpan.textContent = `${player.score} pts`;

      metrics.appendChild(wordsSpan);
      metrics.appendChild(scoreSpan);

      item.appendChild(left);
      item.appendChild(metrics);
      roomLeaderboardList.appendChild(item);
    }
  }

  function renderRoomPodium(room) {
    const isHost = room.hostId === myPlayerId;
    podiumRematchBtn.classList.toggle("hidden", !isHost);

    const winners = room.players.filter((p) => room.winnerIds.includes(p.id));
    if (winners.length === 1) {
      const winner = winners[0];
      const prefix = winner.id === myPlayerId ? "You won!" : `${winner.name} wins!`;
      roomWinnerHeadline.textContent = `${prefix} (${winner.score} pts)`;
    } else if (winners.length > 1) {
      const names = winners.map((w) => (w.id === myPlayerId ? "You" : w.name)).join(" & ");
      roomWinnerHeadline.textContent = `Tie for 1st: ${names} (${winners[0].score} pts)`;
    } else {
      roomWinnerHeadline.textContent = `Round ${room.roundNumber} Complete`;
    }

    roomStandingsTable.innerHTML = "";

    // Header row
    const head = document.createElement("div");
    head.className = "standing-row standing-head";
    head.innerHTML =
      `<span>Rank</span><span>Player</span><span class="standing-stat">Score</span>` +
      `<span class="standing-stat">Words</span><span class="standing-stat standing-col-longest">Longest</span>`;
    roomStandingsTable.appendChild(head);

    for (const player of room.players) {
      const row = document.createElement("div");
      row.className = "standing-row";
      if (room.winnerIds.includes(player.id)) {
        row.classList.add("is-winner");
      }

      const rankEl = document.createElement("span");
      rankEl.className = "standing-rank";
      rankEl.textContent = `#${player.rank}`;

      const playerEl = document.createElement("span");
      playerEl.className = "standing-player";
      const nameNode = document.createElement("span");
      nameNode.textContent = player.name;
      playerEl.appendChild(nameNode);

      if (player.id === myPlayerId) {
        const tag = document.createElement("span");
        tag.className = "mini-tag";
        tag.textContent = "You";
        playerEl.appendChild(tag);
      }
      if (player.wins > 0) {
        const winTag = document.createElement("span");
        winTag.className = "mini-tag tag-host";
        winTag.textContent = `${player.wins} ${player.wins === 1 ? "win" : "wins"}`;
        playerEl.appendChild(winTag);
      }

      const scoreEl = document.createElement("span");
      scoreEl.className = "standing-stat standing-score";
      scoreEl.textContent = `${player.score}`;

      const wordsEl = document.createElement("span");
      wordsEl.className = "standing-stat";
      wordsEl.textContent = `${player.wordCount}`;

      const longestEl = document.createElement("span");
      longestEl.className = "standing-stat standing-longest standing-col-longest";
      longestEl.textContent = player.longestWord ? player.longestWord.toUpperCase() : "—";

      row.appendChild(rankEl);
      row.appendChild(playerEl);
      row.appendChild(scoreEl);
      row.appendChild(wordsEl);
      row.appendChild(longestEl);
      roomStandingsTable.appendChild(row);
    }

    roomPodium.classList.remove("hidden");
  }

  function buildFriendWordMap(room) {
    const map = new Map();
    for (const player of room.players) {
      if (player.id === myPlayerId || !Array.isArray(player.words)) continue;
      for (const word of player.words) {
        let list = map.get(word);
        if (!list) {
          list = [];
          map.set(word, list);
        }
        list.push(player.name);
      }
    }
    return map;
  }

  function renderRoomResults(room) {
    const allWords = Array.from(boardSolution.keys()).sort((a, b) => {
      if (b.length !== a.length) return b.length - a.length;
      return a.localeCompare(b);
    });

    const friendWordMap = buildFriendWordMap(room);
    renderRoomPodium(room);

    resultsTitle.textContent = `Round ${room.roundNumber} Words`;
    resultsSummary.textContent = `You found ${foundWords.length} of ${allWords.length} words.`;

    resultsFilters.classList.remove("hidden");
    renderWordResultsList(allWords, friendWordMap);
    resultsSection.classList.remove("hidden");
  }

  function tickRoomClock() {
    if (!activeRoom || mode !== "friends") {
      stopRoomClock();
      return;
    }

    const syncedNow = Date.now() + serverClockOffset;

    if (activeRoom.status === "countdown" && activeRoom.countdownEndsAt) {
      const remainingMs = activeRoom.countdownEndsAt - syncedNow;
      const secs = Math.max(1, Math.ceil(remainingMs / 1000));
      showBoardOverlay(
        `Round ${activeRoom.roundNumber} · ${activeRoom.difficulty.toUpperCase()}`,
        String(secs),
        "Get ready — everyone starts on the same board!",
        true
      );
      timeLeft = activeRoom.durationSeconds;
      updateTimerDisplay();
      return;
    }

    if (activeRoom.status === "playing" && activeRoom.roundEndsAt) {
      const remainingMs = activeRoom.roundEndsAt - syncedNow;
      timeLeft = Math.max(0, Math.ceil(remainingMs / 1000));
      updateTimerDisplay();
      return;
    }

    stopRoomClock();
  }

  function ensureRoomClockRunning() {
    tickRoomClock();
    if (roomClockIntervalId === null) {
      roomClockIntervalId = setInterval(tickRoomClock, 200);
    }
  }

  function syncRoomBoardAndSolution(room) {
    if (!Array.isArray(room.board) || room.board.length !== WordHuntSolver.TOTAL_CELLS) return;
    const roomKey = `${room.code}:${room.roundNumber}`;
    if (lastRenderedRoomKey !== roomKey) {
      currentBoard = room.board.slice();
      boardSolution = isDictionaryReady
        ? WordHuntSolver.solveBoard(currentBoard, room.difficulty)
        : new Map();
      lastRenderedRoomKey = roomKey;
      renderBoard(currentBoard);
      boardDifficultyBadge.textContent =
        `${room.difficulty} (${boardSolution.size || room.totalBoardWords} words)`;
      boardDifficultyBadge.classList.remove("hidden");
    }
  }

  function applyRoomState(room) {
    if (mode !== "friends") return;

    const prevStatus = activeRoom ? activeRoom.status : null;
    const prevRound = activeRoom ? activeRoom.roundNumber : -1;

    activeRoom = room;
    if (typeof room.serverNow === "number") {
      serverClockOffset = room.serverNow - Date.now();
    }

    const isHost = room.hostId === myPlayerId;
    const isLocked = room.status === "countdown" || room.status === "playing";
    const inLobby = room.status === "lobby";

    // Switch cleanly between dedicated Waiting Lobby (View 2) and Active Match Arena (View 3)
    friendsSetupPanel.classList.add("hidden");
    friendsLobbyPanel.classList.toggle("hidden", !inLobby);
    friendsRoomBar.classList.toggle("hidden", inLobby);
    gameArena.classList.toggle("hidden", inLobby);
    roomLeaderboardSection.classList.toggle("hidden", inLobby);

    // Update room header & lobby code displays
    roomCodeDisplay.textContent = room.code;
    lobbyCodeDisplay.textContent = room.code;
    const count = room.players.length;
    roomPlayerCount.textContent = `${count} ${count === 1 ? "player" : "players"}`;

    const statusLabels = {
      lobby: "Lobby",
      countdown: "Starting…",
      playing: `Round ${room.roundNumber} Live`,
      finished: `Round ${room.roundNumber} Complete`
    };
    roomStatusPill.textContent = statusLabels[room.status] || room.status;

    // Update difficulty & timer selectors in both lobby and match bar
    lobbyDiffButtons.forEach((btn) => {
      const selected = btn.dataset.lobbyDifficulty === room.difficulty;
      btn.classList.toggle("active", selected);
      btn.setAttribute("aria-pressed", String(selected));
      btn.disabled = !isHost || isLocked;
    });

    lobbyTimeButtons.forEach((btn) => {
      const selected = Number(btn.dataset.lobbyDuration) === room.durationSeconds;
      btn.classList.toggle("active", selected);
      btn.setAttribute("aria-pressed", String(selected));
      btn.disabled = !isHost || isLocked;
    });

    // Update lobby-specific controls
    const hostPlayer = room.players.find((p) => p.isHost);
    const hostName = hostPlayer ? hostPlayer.name : "host";
    lobbyHostNote.textContent = isHost ? "You are host" : `Host: ${hostName}`;
    lobbyStartBtn.classList.toggle("hidden", !isHost);
    lobbyStartBtn.disabled = !isDictionaryReady;
    if (isHost) {
      lobbyRoleHint.textContent = count < 2
        ? "Wait for your friend to join above, or click Start Game anytime."
        : "Everyone is here — click Start Game to launch the shared timer!";
    } else {
      lobbyRoleHint.textContent = `Waiting for ${hostName} to click Start Game…`;
    }

    // Update active-match bar start / finish controls & role hint
    if (room.status === "lobby" || room.status === "finished") {
      roomFinishBtn.classList.add("hidden");
      roomStartBtn.classList.toggle("hidden", !isHost);
      roomStartBtn.disabled = !isDictionaryReady;
      roomStartBtn.textContent = "Play Next Round";

      if (isHost) {
        roomRoleHint.textContent = "Ready for another round? Click Play Next Round.";
      } else {
        roomRoleHint.textContent = `Waiting for ${hostName} to start the next round…`;
      }
    } else if (room.status === "countdown") {
      roomStartBtn.classList.add("hidden");
      roomFinishBtn.classList.add("hidden");
      roomRoleHint.textContent = "Synchronized countdown…";
    } else if (room.status === "playing") {
      roomStartBtn.classList.add("hidden");
      roomFinishBtn.classList.remove("hidden");
      roomFinishBtn.disabled = Boolean(room.myFinishedEarly);
      roomFinishBtn.textContent = room.myFinishedEarly ? "Finished" : "Finish Early";
      roomRoleHint.textContent = room.myFinishedEarly
        ? "Waiting for timer or other players…"
        : "Same board, same clock — find as many words as you can!";
    }

    // Sync local player's words & score from authoritative room state
    foundWords = Array.isArray(room.myWords) ? room.myWords.slice() : [];
    foundWordSet = new Set(foundWords);
    score = typeof room.myScore === "number" ? room.myScore : 0;
    updateScoreDisplay();
    renderFoundWords();
    renderLobbyPlayers(room);
    renderRoomLeaderboard(room);

    // Handle per-status board, timer, input, and results
    if (inLobby) {
      stopRoomClock();
      gameActive = false;
      timeLeft = room.durationSeconds;
      updateTimerDisplay();
      setInputEnabled(false);
      hideBoardOverlay();
      resultsSection.classList.add("hidden");
      boardDifficultyBadge.classList.add("hidden");
      lastRenderedRoomKey = "";
      lastFinishedRoomKey = "";
      return;
    }

    if (room.status === "countdown") {
      gameActive = false;
      setInputEnabled(false);
      resultsSection.classList.add("hidden");
      wordInput.value = "";
      setFeedback("");
      lastRenderedRoomKey = "";
      lastFinishedRoomKey = "";
      renderBoard(new Array(WordHuntSolver.TOTAL_CELLS).fill("·"));
      ensureRoomClockRunning();
      pathHint.textContent = "Round is about to start…";
      return;
    }

    if (room.status === "playing") {
      hideBoardOverlay();
      resultsSection.classList.add("hidden");
      syncRoomBoardAndSolution(room);

      const justStarted = prevStatus !== "playing" || prevRound !== room.roundNumber;
      gameActive = !room.myFinishedEarly;
      setInputEnabled(gameActive);
      ensureRoomClockRunning();

      if (justStarted) {
        wordInput.value = "";
        setFeedback("Go! Find words before the timer runs out.", "accepted");
        pathHint.textContent = "Connect touching letters (including diagonals). Minimum 3 letters.";
        if (gameActive) {
          wordInput.focus();
        }
      } else if (room.myFinishedEarly) {
        setFeedback("You finished early. Waiting for the timer or other players…", "warning");
      }
      return;
    }

    if (room.status === "finished") {
      stopRoomClock();
      gameActive = false;
      timeLeft = 0;
      updateTimerDisplay();
      setInputEnabled(false);
      hideBoardOverlay();
      syncRoomBoardAndSolution(room);

      const finishKey = `${room.code}:${room.roundNumber}`;
      if (lastFinishedRoomKey !== finishKey) {
        lastFinishedRoomKey = finishKey;
        currentResultsFilter = "all";
        filterButtons.forEach((btn) => {
          const isAll = btn.dataset.filter === "all";
          btn.classList.toggle("active", isAll);
          btn.setAttribute("aria-pressed", String(isAll));
        });
        setFeedback("Round complete! Compare standings and click any word to view its route.", "warning");
      }

      renderRoomResults(room);
    }
  }

  async function handleCreateRoom() {
    if (!(await refreshMultiplayerAvailability())) return;

    const name = playerNameInput.value.trim();
    if (!name) {
      setSetupMessage("Please enter your display name first.", "warning");
      playerNameInput.focus();
      return;
    }

    createRoomBtn.disabled = true;
    joinRoomBtn.disabled = true;
    setSetupMessage("Creating room…");

    try {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, name);
      const data = await apiRequest("/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          name,
          difficulty: roomCreateDifficulty,
          durationSeconds: roomCreateDuration
        })
      });

      myPlayerId = data.playerId;
      saveRoomSession(data.room.code, myPlayerId, name);
      updateUrlRoomParam(data.room.code);
      setSetupMessage("");
      applyRoomState(data.room);
      connectRoomStream(data.room.code, myPlayerId);
    } catch (err) {
      setSetupMessage(err.message, "error");
    } finally {
      createRoomBtn.disabled = false;
      joinRoomBtn.disabled = false;
    }
  }

  async function joinRoomByCode(code, name, existingPlayerId = null) {
    if (!(await refreshMultiplayerAvailability())) return false;

    const cleanCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const cleanName = name.trim();

    if (!cleanName) {
      setSetupMessage("Please enter your display name first.", "warning");
      playerNameInput.focus();
      return false;
    }
    if (cleanCode.length !== 4) {
      setSetupMessage("Room codes are 4 characters (for example, K7MP).", "warning");
      roomCodeInput.focus();
      return false;
    }

    createRoomBtn.disabled = true;
    joinRoomBtn.disabled = true;
    setSetupMessage(`Joining room ${cleanCode}…`);

    try {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, cleanName);
      const data = await apiRequest(`/api/rooms/${encodeURIComponent(cleanCode)}/join`, {
        method: "POST",
        body: JSON.stringify({
          name: cleanName,
          playerId: existingPlayerId || undefined
        })
      });

      myPlayerId = data.playerId;
      saveRoomSession(data.room.code, myPlayerId, cleanName);
      updateUrlRoomParam(data.room.code);
      setSetupMessage("");
      applyRoomState(data.room);
      connectRoomStream(data.room.code, myPlayerId);
      return true;
    } catch (err) {
      setSetupMessage(err.message, "error");
      return false;
    } finally {
      createRoomBtn.disabled = false;
      joinRoomBtn.disabled = false;
    }
  }

  async function leaveActiveRoom(notifyServer = true) {
    const roomToLeave = activeRoom;
    const playerToLeave = myPlayerId;

    closeRoomStream();
    stopRoomClock();
    activeRoom = null;
    myPlayerId = null;
    lastRenderedRoomKey = "";
    lastFinishedRoomKey = "";
    clearRoomSession();
    updateUrlRoomParam(null);

    if (notifyServer && roomToLeave && playerToLeave) {
      try {
        await apiRequest(`/api/rooms/${encodeURIComponent(roomToLeave.code)}/leave`, {
          method: "POST",
          body: JSON.stringify({ playerId: playerToLeave })
        });
      } catch (_err) {
        // Ignore network errors when leaving
      }
    }

    gameActive = false;
    foundWords = [];
    foundWordSet = new Set();
    score = 0;
    timeLeft = ROUND_SECONDS;
    updateScoreDisplay();
    updateTimerDisplay();
    renderFoundWords();
    setInputEnabled(false);
    hideBoardOverlay();
    resultsSection.classList.add("hidden");
    roomPodium.classList.add("hidden");
    resultsFilters.classList.add("hidden");
    friendsLobbyPanel.classList.add("hidden");
    friendsRoomBar.classList.add("hidden");
    roomLeaderboardSection.classList.add("hidden");
    boardDifficultyBadge.classList.add("hidden");
    setFeedback("");

    if (mode === "friends") {
      friendsSetupPanel.classList.remove("hidden");
      gameArena.classList.add("hidden");
    } else {
      gameArena.classList.remove("hidden");
    }
  }

  async function updateRoomSettings(patch) {
    if (!activeRoom || !myPlayerId) return;
    try {
      const data = await apiRequest(`/api/rooms/${encodeURIComponent(activeRoom.code)}/settings`, {
        method: "POST",
        body: JSON.stringify({ playerId: myPlayerId, ...patch })
      });
      if (data.room) {
        applyRoomState(data.room);
      }
    } catch (err) {
      setFeedback(err.message, "error");
    }
  }

  async function startMultiplayerRound() {
    if (!activeRoom || !myPlayerId) return;
    lobbyStartBtn.disabled = true;
    roomStartBtn.disabled = true;
    podiumRematchBtn.disabled = true;
    try {
      const data = await apiRequest(`/api/rooms/${encodeURIComponent(activeRoom.code)}/start`, {
        method: "POST",
        body: JSON.stringify({ playerId: myPlayerId })
      });
      if (data.room) {
        applyRoomState(data.room);
      }
    } catch (err) {
      setFeedback(err.message, "error");
    } finally {
      lobbyStartBtn.disabled = false;
      roomStartBtn.disabled = false;
      podiumRematchBtn.disabled = false;
    }
  }

  async function finishMultiplayerEarly() {
    if (!activeRoom || !myPlayerId) return;
    roomFinishBtn.disabled = true;
    try {
      const data = await apiRequest(`/api/rooms/${encodeURIComponent(activeRoom.code)}/finish`, {
        method: "POST",
        body: JSON.stringify({ playerId: myPlayerId })
      });
      if (data.room) {
        applyRoomState(data.room);
      }
    } catch (err) {
      setFeedback(err.message, "error");
      roomFinishBtn.disabled = false;
    }
  }

  /* --------------------------------------------------------------------------
   * Mode Switching
   * ------------------------------------------------------------------------ */

  async function setMode(nextMode) {
    if (nextMode === mode) {
      if (mode === "friends" && !activeRoom) {
        await refreshMultiplayerAvailability();
      }
      return;
    }

    if (mode === "friends" && activeRoom) {
      await leaveActiveRoom(true);
    }

    if (mode === "solo" && gameActive) {
      stopTimer();
      gameActive = false;
      setInputEnabled(false);
      giveUpBtn.disabled = true;
    }

    mode = nextMode;

    modeButtons.forEach((btn) => {
      const isSelected = btn.dataset.mode === mode;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-pressed", String(isSelected));
    });

    const isFriends = mode === "friends";
    soloDifficultyGroup.classList.toggle("hidden", isFriends);
    soloTimerGroup.classList.toggle("hidden", isFriends);
    soloActionButtons.classList.toggle("hidden", isFriends);

    resultsSection.classList.add("hidden");
    roomPodium.classList.add("hidden");
    resultsFilters.classList.add("hidden");
    hideBoardOverlay();
    setFeedback("");
    setSetupMessage("");

    if (isFriends) {
      const inActiveMatch = Boolean(activeRoom && activeRoom.status !== "lobby");
      const inWaitingLobby = Boolean(activeRoom && activeRoom.status === "lobby");
      friendsSetupPanel.classList.toggle("hidden", Boolean(activeRoom));
      friendsLobbyPanel.classList.toggle("hidden", !inWaitingLobby);
      friendsRoomBar.classList.toggle("hidden", !inActiveMatch);
      gameArena.classList.toggle("hidden", !inActiveMatch);
      roomLeaderboardSection.classList.toggle("hidden", !inActiveMatch);
      boardDifficultyBadge.classList.add("hidden");
      setInputEnabled(false);

      createRoomBtn.disabled = false;
      joinRoomBtn.disabled = false;
      const available = await refreshMultiplayerAvailability();
      if (available && !activeRoom && !playerNameInput.value.trim()) {
        playerNameInput.focus();
      }
    } else {
      friendsSetupPanel.classList.add("hidden");
      friendsLobbyPanel.classList.add("hidden");
      friendsRoomBar.classList.add("hidden");
      roomLeaderboardSection.classList.add("hidden");
      gameArena.classList.remove("hidden");
      foundWords = [];
      foundWordSet = new Set();
      score = 0;
      timeLeft = selectedSoloDuration;
      updateScoreDisplay();
      updateTimerDisplay();
      renderFoundWords();
      renderBoard(WordHuntSolver.SAMPLE_BOARD);
      boardDifficultyBadge.classList.add("hidden");
      pathHint.innerHTML = "Pick a difficulty and click <strong>New Game</strong> to start.";
    }
  }

  /* --------------------------------------------------------------------------
   * Word Submission (Solo + Friends)
   * ------------------------------------------------------------------------ */

  async function handleWordSubmit(event) {
    event.preventDefault();
    if (!gameActive) return;

    const word = wordInput.value.trim().toLowerCase();
    wordInput.value = "";
    wordInput.focus();

    if (!word) return;

    if (word.length < WordHuntSolver.MIN_WORD_LENGTH) {
      setFeedback("Too short — words must be at least 3 letters.", "warning");
      return;
    }

    const activeDifficulty =
      mode === "friends" && activeRoom ? activeRoom.difficulty : activeSoloDifficulty;

    if (!WordHuntSolver.isInWordList(word, activeDifficulty)) {
      const wordTier = WordHuntSolver.lookupTier(word);
      const tierLabel = WordHuntSolver.TIER_LABELS[wordTier];
      const activeLabel =
        WordHuntSolver.TIER_LABELS[WordHuntSolver.TIER_IDS[activeDifficulty] || 1];
      if (wordTier > 0 && tierLabel) {
        setFeedback(
          `"${word.toUpperCase()}" is a ${tierLabel}-tier word (not in ${activeLabel} mode).`,
          "warning"
        );
      } else {
        setFeedback(`"${word.toUpperCase()}" is not in word list.`, "error");
      }
      return;
    }

    if (!boardSolution.has(word)) {
      setFeedback(`"${word.toUpperCase()}" is not on this board.`, "error");
      return;
    }

    if (foundWordSet.has(word)) {
      setFeedback(`"${word.toUpperCase()}" was already found.`, "warning");
      return;
    }

    const pts = WordHuntSolver.scoreWord(word);

    if (mode === "solo") {
      foundWordSet.add(word);
      foundWords.push(word);
      score += pts;

      updateScoreDisplay();
      renderFoundWords();
      setFeedback(`Accepted! "${word.toUpperCase()}" (+${pts} ${pts === 1 ? "pt" : "pts"})`, "accepted");
      return;
    }

    // Multiplayer mode: optimistic local feedback + authoritative server scoring
    if (!activeRoom || !myPlayerId) return;

    foundWordSet.add(word);
    foundWords.push(word);
    score += pts;
    updateScoreDisplay();
    renderFoundWords();
    setFeedback(`Accepted! "${word.toUpperCase()}" (+${pts} ${pts === 1 ? "pt" : "pts"})`, "accepted");

    try {
      const result = await apiRequest(`/api/rooms/${encodeURIComponent(activeRoom.code)}/word`, {
        method: "POST",
        body: JSON.stringify({ playerId: myPlayerId, word })
      });

      if (!result.accepted) {
        // Roll back optimistic addition if server rejected (e.g., round just ended)
        foundWordSet.delete(word);
        const idx = foundWords.lastIndexOf(word);
        if (idx !== -1) foundWords.splice(idx, 1);
        score = Math.max(0, score - pts);
        updateScoreDisplay();
        renderFoundWords();
        setFeedback(result.message || "Word could not be recorded.", "warning");
      }
      if (result.room) {
        applyRoomState(result.room);
      }
    } catch (err) {
      foundWordSet.delete(word);
      const idx = foundWords.lastIndexOf(word);
      if (idx !== -1) foundWords.splice(idx, 1);
      score = Math.max(0, score - pts);
      updateScoreDisplay();
      renderFoundWords();
      setFeedback(`Could not submit word: ${err.message}`, "error");
    }
  }

  /* --------------------------------------------------------------------------
   * Initialization
   * ------------------------------------------------------------------------ */

  async function init() {
    initTheme();

    // Restore saved player name
    const savedName = localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
    if (savedName) {
      playerNameInput.value = savedName;
    }

    renderBoard(currentBoard);
    updateTimerDisplay();
    updateScoreDisplay();
    setInputEnabled(false);
    giveUpBtn.disabled = true;
    newGameBtn.disabled = true;

    // Mode switcher
    modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        setMode(btn.dataset.mode);
      });
    });

    // Solo controls
    diffButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedDifficulty = btn.dataset.difficulty;
        diffButtons.forEach((other) => {
          const isSelected = other === btn;
          other.classList.toggle("active", isSelected);
          other.setAttribute("aria-pressed", String(isSelected));
        });
      });
    });

    soloTimeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSoloDuration = Number(btn.dataset.duration);
        soloTimeButtons.forEach((other) => {
          const isSelected = other === btn;
          other.classList.toggle("active", isSelected);
          other.setAttribute("aria-pressed", String(isSelected));
        });
        if (mode === "solo" && !gameActive) {
          timeLeft = selectedSoloDuration;
          updateTimerDisplay();
        }
      });
    });

    newGameBtn.addEventListener("click", startNewGame);
    giveUpBtn.addEventListener("click", () => {
      if (mode === "solo" && gameActive) {
        endSoloGame("giveup");
      }
    });

    // Friends setup & waiting lobby controls
    backToSoloBtn.addEventListener("click", () => {
      setMode("solo");
    });

    roomDiffButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        roomCreateDifficulty = btn.dataset.roomDifficulty;
        roomDiffButtons.forEach((other) => {
          const isSelected = other === btn;
          other.classList.toggle("active", isSelected);
          other.setAttribute("aria-pressed", String(isSelected));
        });
      });
    });

    roomTimeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        roomCreateDuration = Number(btn.dataset.duration);
        roomTimeButtons.forEach((other) => {
          const isSelected = other === btn;
          other.classList.toggle("active", isSelected);
          other.setAttribute("aria-pressed", String(isSelected));
        });
      });
    });

    roomCodeInput.addEventListener("input", () => {
      roomCodeInput.value = roomCodeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
    });

    createRoomBtn.addEventListener("click", handleCreateRoom);
    joinRoomForm.addEventListener("submit", (event) => {
      event.preventDefault();
      joinRoomByCode(roomCodeInput.value, playerNameInput.value);
    });

    // Waiting lobby & active match controls
    lobbyCopyCodeBtn.addEventListener("click", () => {
      if (activeRoom) {
        copyTextWithFeedback(activeRoom.code, lobbyCopyCodeBtn, "Copy Code");
      }
    });

    lobbyCopyLinkBtn.addEventListener("click", () => {
      if (activeRoom) {
        const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${activeRoom.code}`;
        copyTextWithFeedback(inviteUrl, lobbyCopyLinkBtn, "Copy Invite Link");
      }
    });

    lobbyLeaveBtn.addEventListener("click", () => {
      leaveActiveRoom(true);
    });

    lobbyStartBtn.addEventListener("click", startMultiplayerRound);

    copyCodeBtn.addEventListener("click", () => {
      if (activeRoom) {
        copyTextWithFeedback(activeRoom.code, copyCodeBtn, "Copy Code");
      }
    });

    copyLinkBtn.addEventListener("click", () => {
      if (activeRoom) {
        const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${activeRoom.code}`;
        copyTextWithFeedback(inviteUrl, copyLinkBtn, "Copy Invite Link");
      }
    });

    leaveRoomBtn.addEventListener("click", () => {
      leaveActiveRoom(true);
    });

    lobbyDiffButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        updateRoomSettings({ difficulty: btn.dataset.lobbyDifficulty });
      });
    });

    lobbyTimeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        updateRoomSettings({ durationSeconds: Number(btn.dataset.lobbyDuration) });
      });
    });

    roomStartBtn.addEventListener("click", startMultiplayerRound);
    podiumRematchBtn.addEventListener("click", startMultiplayerRound);
    roomFinishBtn.addEventListener("click", finishMultiplayerEarly);

    // Results filters (Friends mode)
    filterButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        currentResultsFilter = btn.dataset.filter;
        filterButtons.forEach((other) => {
          const isSelected = other === btn;
          other.classList.toggle("active", isSelected);
          other.setAttribute("aria-pressed", String(isSelected));
        });
        if (activeRoom && activeRoom.status === "finished") {
          renderRoomResults(activeRoom);
        }
      });
    });

    wordForm.addEventListener("submit", handleWordSubmit);
    window.addEventListener("resize", () => {
      if (activeHighlightPath) {
        drawPathLine(activeHighlightPath);
      }
    });
    window.addEventListener("focus", () => {
      if (mode === "friends" && !activeRoom) {
        refreshMultiplayerAvailability();
      }
    });

    // Load tiered lexicon and build the Multi-Tier Trie
    showStatusBanner("Loading intelligent word list and preparing solver…", "loading");
    try {
      await WordHuntSolver.loadWordList("data/lexicon.txt");
      isDictionaryReady = true;
      hideStatusBanner();
      newGameBtn.disabled = false;

      // If a room already arrived while dictionary was loading, solve its board now
      if (activeRoom && activeRoom.board) {
        lastRenderedRoomKey = "";
        applyRoomState(activeRoom);
      }
    } catch (err) {
      isDictionaryReady = false;
      showStatusBanner(
        `Failed to load data/lexicon.txt: ${err.message} Serve this folder over a local HTTP server (not file://).`,
        "error"
      );
    }

    // Handle invite links (?room=CODE) or reconnecting to a previous room session
    const params = new URLSearchParams(window.location.search);
    const inviteCode = (params.get("room") || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const savedSession = loadRoomSession();

    if (inviteCode.length === 4) {
      await setMode("friends");
      roomCodeInput.value = inviteCode;

      if (isMultiplayerAvailable) {
        if (savedSession && savedSession.code === inviteCode && savedSession.playerId) {
          const ok = await joinRoomByCode(inviteCode, savedSession.name || playerNameInput.value || "Player", savedSession.playerId);
          if (!ok) {
            clearRoomSession();
          }
        } else if (playerNameInput.value.trim()) {
          setSetupMessage(`Invited to room ${inviteCode}. Click Join Room to enter!`, "accepted");
          joinRoomBtn.focus();
        } else {
          setSetupMessage(`Invited to room ${inviteCode}. Enter your name to join!`, "accepted");
          playerNameInput.focus();
        }
      }
    } else if (savedSession) {
      const available = await checkMultiplayerBackend();
      if (available) {
        await setMode("friends");
        const ok = await joinRoomByCode(
          savedSession.code,
          savedSession.name || playerNameInput.value || "Player",
          savedSession.playerId
        );
        if (!ok) {
          clearRoomSession();
          await setMode("solo");
        }
      }
    }
  }

  init();
})();
