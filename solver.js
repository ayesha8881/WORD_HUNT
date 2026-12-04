/**
 * solver.js
 * Shared Word Hunt engine for both Browser (game.js) and Node.js (server.js).
 *
 * Uses a flat Int32Array Multi-Tier Trie built from data/lexicon.txt
 * (WordNet + wordfreq + English connectives):
 *   - Tier 1 (Easy):   everyday, frequently used English words
 *   - Tier 2 (Medium): expanded, familiar and moderately uncommon words
 *   - Tier 3 (Hard):   advanced, less frequently used legitimate words
 */

(function (global) {
  "use strict";

  const GRID_SIZE = 4;
  const TOTAL_CELLS = GRID_SIZE * GRID_SIZE;
  const MIN_WORD_LENGTH = 3;
  const MAX_GENERATOR_ATTEMPTS = 250;

  const TIER_IDS = {
    easy: 1,
    medium: 2,
    hard: 3
  };

  const TIER_LABELS = {
    1: "Easy",
    2: "Medium",
    3: "Hard"
  };

  // Fixed sample board shown before the player starts their first game
  const SAMPLE_BOARD = [
    "t", "r", "a", "p",
    "s", "e", "i", "n",
    "l", "o", "t", "s",
    "d", "a", "r", "e"
  ];

  // Minimum number of valid tier-specific words required for each difficulty
  const DIFFICULTY_MIN_WORDS = {
    easy: 45,
    medium: 65,
    hard: 80
  };

  // Approximate English letter frequencies (percentages) used to pick random tiles
  const LETTER_FREQUENCIES = [
    ["e", 12.70], ["t", 9.06], ["a", 8.17], ["o", 7.51], ["i", 6.97],
    ["n", 6.75], ["s", 6.33], ["h", 6.09], ["r", 5.99], ["d", 4.25],
    ["l", 4.03], ["c", 2.78], ["u", 2.76], ["m", 2.41], ["w", 2.36],
    ["f", 2.23], ["g", 2.02], ["y", 1.97], ["p", 1.93], ["b", 1.49],
    ["v", 0.98], ["k", 0.77], ["j", 0.15], ["x", 0.15], ["q", 0.10],
    ["z", 0.07]
  ];

  const VOWELS = new Set(["a", "e", "i", "o", "u"]);

  const CUMULATIVE_WEIGHTS = [];
  let totalWeight = 0;
  for (const [letter, weight] of LETTER_FREQUENCIES) {
    totalWeight += weight;
    CUMULATIVE_WEIGHTS.push({ letter, threshold: totalWeight });
  }

  // Precompute all 8 touching neighbor indices for each of the 16 squares on the 4x4 grid
  const NEIGHBORS = Array.from({ length: TOTAL_CELLS }, (_, index) => {
    const row = Math.floor(index / GRID_SIZE);
    const col = index % GRID_SIZE;
    const list = [];

    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nextRow = row + dr;
        const nextCol = col + dc;
        if (nextRow >= 0 && nextRow < GRID_SIZE && nextCol >= 0 && nextCol < GRID_SIZE) {
          list.push(nextRow * GRID_SIZE + nextCol);
        }
      }
    }

    return Uint8Array.from(list);
  });

  // Flat Int32Array Trie layout: 28 slots per node
  // [0..25] = child node index for 'a'..'z' (0 means absent)
  // [26]    = terminalTier (0 = non-word, 1 = Easy, 2 = Medium, 3 = Hard)
  // [27]    = minSubtreeTier (lowest tier present anywhere in this subtree)
  const STRIDE = 28;
  const SLOT_TERMINAL_TIER = 26;
  const SLOT_MIN_SUBTREE_TIER = 27;
  const UNSET_TIER = 99;
  const CHAR_CODE_A = 97;

  let trieNodes = null;
  let trieNodeCount = 0;
  let trieCapacity = 0;
  let totalLoadedWords = 0;

  function resolveTierId(difficulty) {
    return TIER_IDS[difficulty] || TIER_IDS.easy;
  }

  function initTrie(initialCapacity = 65536) {
    trieCapacity = initialCapacity;
    trieNodes = new Int32Array(initialCapacity * STRIDE);
    trieNodeCount = 1; // Node 0 = root
    trieNodes[SLOT_MIN_SUBTREE_TIER] = UNSET_TIER;
    totalLoadedWords = 0;
  }

  function allocNode() {
    if (trieNodeCount >= trieCapacity) {
      const nextCapacity = trieCapacity * 2;
      const grown = new Int32Array(nextCapacity * STRIDE);
      grown.set(trieNodes);
      trieNodes = grown;
      trieCapacity = nextCapacity;
    }
    const id = trieNodeCount++;
    trieNodes[id * STRIDE + SLOT_MIN_SUBTREE_TIER] = UNSET_TIER;
    return id;
  }

  function insertIntoTrie(word, tier) {
    if (!word || word.length < MIN_WORD_LENGTH) return;
    let nodeId = 0;
    if (tier < trieNodes[SLOT_MIN_SUBTREE_TIER]) {
      trieNodes[SLOT_MIN_SUBTREE_TIER] = tier;
    }

    for (let i = 0; i < word.length; i++) {
      const chIdx = word.charCodeAt(i) - CHAR_CODE_A;
      if (chIdx < 0 || chIdx >= 26) return;

      const slot = nodeId * STRIDE + chIdx;
      let childId = trieNodes[slot];
      if (childId === 0) {
        childId = allocNode();
        trieNodes[slot] = childId;
      }
      nodeId = childId;

      const minSlot = nodeId * STRIDE + SLOT_MIN_SUBTREE_TIER;
      if (tier < trieNodes[minSlot]) {
        trieNodes[minSlot] = tier;
      }
    }

    const termSlot = nodeId * STRIDE + SLOT_TERMINAL_TIER;
    const prevTier = trieNodes[termSlot];
    if (prevTier === 0) {
      trieNodes[termSlot] = tier;
      totalLoadedWords += 1;
    } else if (tier < prevTier) {
      trieNodes[termSlot] = tier;
    }
  }

  function compactTrie() {
    const exactLength = trieNodeCount * STRIDE;
    if (trieNodes && trieNodes.length > exactLength) {
      trieNodes = trieNodes.slice(0, exactLength);
      trieCapacity = trieNodeCount;
    }
  }

  /**
   * Detects whether input text is front-coded (<tier><2-digit-lcp><suffix>)
   * or plain newline-delimited word list, and builds the Multi-Tier Trie.
   */
  function loadWordListFromText(text) {
    initTrie(65536);

    const len = text.length;
    let i = 0;
    while (i < len && text.charCodeAt(i) <= 32) i++;

    // Front-coded lexicon lines begin with digit '1', '2', or '3' followed by 2 digits
    const isFrontCoded =
      i + 2 < len &&
      text.charCodeAt(i) >= 49 && text.charCodeAt(i) <= 51 &&
      text.charCodeAt(i + 1) >= 48 && text.charCodeAt(i + 1) <= 57 &&
      text.charCodeAt(i + 2) >= 48 && text.charCodeAt(i + 2) <= 57;

    if (isFrontCoded) {
      let prev = "";
      while (i < len) {
        if (text.charCodeAt(i) <= 32) {
          i++;
          continue;
        }
        let lineEnd = text.indexOf("\n", i);
        if (lineEnd === -1) lineEnd = len;

        let end = lineEnd;
        if (end > i && text.charCodeAt(end - 1) === 13) end--;

        if (end - i >= 4) {
          const tier = text.charCodeAt(i) - 48;
          const lcp = (text.charCodeAt(i + 1) - 48) * 10 + (text.charCodeAt(i + 2) - 48);
          const suffix = text.slice(i + 3, end);
          const word = lcp === 0 ? suffix : prev.slice(0, lcp) + suffix;
          if (tier >= 1 && tier <= 3) {
            insertIntoTrie(word, tier);
          }
          prev = word;
        }
        i = lineEnd + 1;
      }
    } else {
      // Plain newline-delimited fallback (all words assigned to Tier 1)
      const lines = text.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx++) {
        const word = lines[idx].trim().toLowerCase();
        if (word.length >= MIN_WORD_LENGTH) {
          insertIntoTrie(word, TIER_IDS.easy);
        }
      }
    }

    if (totalLoadedWords === 0) {
      throw new Error("Lexicon loaded, but no valid words were found.");
    }

    compactTrie();
    return totalLoadedWords;
  }

  /**
   * Fetches data/lexicon.txt (or another URL) and populates the Multi-Tier Trie.
   */
  async function loadWordList(url = "data/lexicon.txt") {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
    }
    const text = await response.text();
    return loadWordListFromText(text);
  }

  /**
   * Returns 0 if the word is absent from the lexicon, or 1/2/3 for its tier (Easy/Medium/Hard).
   */
  function lookupTier(word) {
    if (!trieNodes || !word || word.length < MIN_WORD_LENGTH) return 0;
    let nodeId = 0;
    for (let i = 0; i < word.length; i++) {
      const chIdx = word.charCodeAt(i) - CHAR_CODE_A;
      if (chIdx < 0 || chIdx >= 26) return 0;
      const childId = trieNodes[nodeId * STRIDE + chIdx];
      if (childId === 0) return 0;
      nodeId = childId;
    }
    return trieNodes[nodeId * STRIDE + SLOT_TERMINAL_TIER];
  }

  /**
   * Returns true if the lowercase word is valid for the given difficulty tier.
   * Defaults to checking across all tiers ("hard") if difficulty is omitted.
   */
  function isInWordList(word, difficulty = "hard") {
    const tier = lookupTier(word);
    if (tier === 0) return false;
    return tier <= resolveTierId(difficulty);
  }

  /**
   * Returns the point value of a word based on its length:
   * 3-4 = 1, 5 = 2, 6 = 3, 7 = 5, 8+ = 11.
   */
  function scoreWord(word) {
    const len = word.length;
    if (len < MIN_WORD_LENGTH) return 0;
    if (len <= 4) return 1;
    if (len === 5) return 2;
    if (len === 6) return 3;
    if (len === 7) return 5;
    return 11;
  }

  /**
   * Solves a 16-letter board using depth-first search with tier-aware prefix pruning.
   * Only discovers words belonging to the active difficulty tier (`tier <= maxTier`).
   * Returns a Map: word -> array of square indices [i0, i1, ...].
   */
  function solveBoard(board, difficulty = "easy") {
    if (!trieNodes) {
      throw new Error("Word list has not been loaded yet.");
    }

    const maxTier = resolveTierId(difficulty);
    const boardCharIdx = new Int8Array(TOTAL_CELLS);
    for (let i = 0; i < TOTAL_CELLS; i++) {
      const code = String(board[i] || "").toLowerCase().charCodeAt(0) - CHAR_CODE_A;
      boardCharIdx[i] = code >= 0 && code < 26 ? code : -1;
    }

    const foundWords = new Map();
    const visited = new Uint8Array(TOTAL_CELLS);
    const pathStack = new Int16Array(TOTAL_CELLS);
    const charStack = new Array(TOTAL_CELLS);

    function dfs(cellIndex, nodeId, depth) {
      const baseOffset = nodeId * STRIDE;
      const termTier = trieNodes[baseOffset + SLOT_TERMINAL_TIER];
      if (termTier > 0 && termTier <= maxTier && depth >= MIN_WORD_LENGTH) {
        const word = charStack.slice(0, depth).join("");
        if (!foundWords.has(word)) {
          const path = new Array(depth);
          for (let k = 0; k < depth; k++) path[k] = pathStack[k];
          foundWords.set(word, path);
        }
      }

      const neighbors = NEIGHBORS[cellIndex];
      for (let i = 0; i < neighbors.length; i++) {
        const nextIndex = neighbors[i];
        if (visited[nextIndex]) continue;

        const chIdx = boardCharIdx[nextIndex];
        if (chIdx < 0) continue;

        const childId = trieNodes[baseOffset + chIdx];
        if (childId === 0) continue;

        // Tier-aware prefix pruning: stop if no descendant belongs to <= maxTier
        if (trieNodes[childId * STRIDE + SLOT_MIN_SUBTREE_TIER] > maxTier) continue;

        visited[nextIndex] = 1;
        pathStack[depth] = nextIndex;
        charStack[depth] = board[nextIndex];
        dfs(nextIndex, childId, depth + 1);
        visited[nextIndex] = 0;
      }
    }

    for (let startIndex = 0; startIndex < TOTAL_CELLS; startIndex++) {
      const chIdx = boardCharIdx[startIndex];
      if (chIdx < 0) continue;

      const firstNode = trieNodes[chIdx];
      if (firstNode === 0) continue;
      if (trieNodes[firstNode * STRIDE + SLOT_MIN_SUBTREE_TIER] > maxTier) continue;

      visited[startIndex] = 1;
      pathStack[0] = startIndex;
      charStack[0] = board[startIndex];
      dfs(startIndex, firstNode, 1);
      visited[startIndex] = 0;
    }

    return foundWords;
  }

  function pickRandomLetter() {
    const target = Math.random() * totalWeight;
    for (let i = 0; i < CUMULATIVE_WEIGHTS.length; i++) {
      if (target <= CUMULATIVE_WEIGHTS[i].threshold) {
        return CUMULATIVE_WEIGHTS[i].letter;
      }
    }
    return "e";
  }

  /**
   * Generates a 16-letter board with balanced vowel count (5 to 7 vowels)
   * so boards stay rich and playable across every difficulty tier.
   */
  function createRandomBoard() {
    for (let tries = 0; tries < 25; tries++) {
      const board = new Array(TOTAL_CELLS);
      let vowelCount = 0;
      for (let i = 0; i < TOTAL_CELLS; i++) {
        const ch = pickRandomLetter();
        board[i] = ch;
        if (VOWELS.has(ch)) vowelCount++;
      }
      if (vowelCount >= 5 && vowelCount <= 7) {
        return board;
      }
    }

    const fallback = new Array(TOTAL_CELLS);
    for (let i = 0; i < TOTAL_CELLS; i++) {
      fallback[i] = pickRandomLetter();
    }
    return fallback;
  }

  /**
   * Generates and solves boards until one meets the minimum word count for the chosen difficulty.
   * Stops after MAX_GENERATOR_ATTEMPTS and returns the best board found.
   */
  function generateBoard(difficulty = "easy") {
    const normalizedDiff = TIER_IDS[difficulty] ? difficulty : "easy";
    const minWords = DIFFICULTY_MIN_WORDS[normalizedDiff];

    let bestBoard = null;
    let bestSolution = null;
    let bestCount = -1;
    let attempts = 0;

    for (let attempt = 1; attempt <= MAX_GENERATOR_ATTEMPTS; attempt++) {
      attempts = attempt;
      const candidateBoard = createRandomBoard();
      const candidateSolution = solveBoard(candidateBoard, normalizedDiff);
      const wordCount = candidateSolution.size;

      if (wordCount > bestCount) {
        bestCount = wordCount;
        bestBoard = candidateBoard;
        bestSolution = candidateSolution;
      }

      if (wordCount >= minWords) {
        return {
          board: candidateBoard,
          words: candidateSolution,
          difficulty: normalizedDiff,
          attempts,
          metMinimum: true,
          minWords
        };
      }
    }

    return {
      board: bestBoard,
      words: bestSolution,
      difficulty: normalizedDiff,
      attempts,
      metMinimum: false,
      minWords
    };
  }

  const api = {
    GRID_SIZE,
    TOTAL_CELLS,
    MIN_WORD_LENGTH,
    MAX_GENERATOR_ATTEMPTS,
    SAMPLE_BOARD,
    TIER_IDS,
    TIER_LABELS,
    DIFFICULTY_MIN_WORDS,
    loadWordListFromText,
    loadWordList,
    lookupTier,
    isInWordList,
    scoreWord,
    solveBoard,
    generateBoard
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.WordHuntSolver = api;
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : null);
