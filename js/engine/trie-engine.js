/**
 * js/engine/trie-engine.js
 *
 * High-performance, environment-agnostic WordHunt word engine.
 * Works identically in Web Workers, browser main thread, and Node.js.
 *
 * Key design choices:
 *   1. Flat Int32Array Multi-Tier Trie (28 ints per node: 26 children + terminalTier + minSubtreeTier).
 *      Eliminates hundreds of thousands of GC-managed JS objects and supports O(1) tier-aware pruning.
 *   2. Front-coded lexicon decoder for fast, low-memory dictionary ingestion.
 *   3. Configurable gridSize (default 4x4, scalable to 5x5/6x6) with cached adjacency lists.
 *   4. Vowel-balanced weighted English letter generator for rich, playable boards.
 */

export const DEFAULT_GRID_SIZE = 4;
export const MIN_WORD_LENGTH = 3;

export const TIER_IDS = Object.freeze({
  easy: 1,
  medium: 2,
  hard: 3
});

export const DEFAULT_TIER_CONFIG = Object.freeze({
  easy: { id: 1, label: "Easy", minBoardWords: 45 },
  medium: { id: 2, label: "Medium", minBoardWords: 60 },
  hard: { id: 3, label: "Hard", minBoardWords: 75 }
});

export const SAMPLE_BOARD = Object.freeze([
  "h", "p", "t", "l",
  "o", "o", "e", "n",
  "n", "o", "e", "c",
  "c", "e", "a", "n"
]);

// Approximate English letter frequencies used for tile distribution
const LETTER_FREQUENCIES = [
  ["e", 12.70], ["t", 9.06], ["a", 8.17], ["o", 7.51], ["i", 6.97],
  ["n", 6.75], ["s", 6.33], ["h", 6.09], ["r", 5.99], ["d", 4.25],
  ["l", 4.03], ["c", 2.78], ["u", 2.76], ["m", 2.41], ["w", 2.36],
  ["f", 2.23], ["g", 2.02], ["y", 1.97], ["p", 1.93], ["b", 1.49],
  ["v", 0.98], ["k", 0.77], ["j", 0.15], ["x", 0.15], ["q", 0.10],
  ["z", 0.07]
];

const CUMULATIVE_WEIGHTS = [];
let TOTAL_LETTER_WEIGHT = 0;
for (const [letter, weight] of LETTER_FREQUENCIES) {
  TOTAL_LETTER_WEIGHT += weight;
  CUMULATIVE_WEIGHTS.push({ letter, threshold: TOTAL_LETTER_WEIGHT });
}

const VOWELS = new Set(["a", "e", "i", "o", "u"]);
const STRIDE = 28;
const SLOT_TERMINAL_TIER = 26;
const SLOT_MIN_SUBTREE_TIER = 27;
const UNSET_TIER = 99;
const CHAR_CODE_A = 97;

// Cache precomputed adjacency lists by gridSize for O(1) reuse across board solves
const NEIGHBOR_CACHE = new Map();

export function getNeighbors(gridSize = DEFAULT_GRID_SIZE) {
  if (NEIGHBOR_CACHE.has(gridSize)) {
    return NEIGHBOR_CACHE.get(gridSize);
  }
  const totalCells = gridSize * gridSize;
  const neighbors = Array.from({ length: totalCells }, (_, idx) => {
    const row = Math.floor(idx / gridSize);
    const col = idx % gridSize;
    const list = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = row + dr;
        const nc = col + dc;
        if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize) {
          list.push(nr * gridSize + nc);
        }
      }
    }
    return Uint8Array.from(list);
  });
  NEIGHBOR_CACHE.set(gridSize, neighbors);
  return neighbors;
}

/**
 * Compact Int32Array-backed Trie encoding all vocabulary tiers simultaneously.
 * Node 0 is the root. Each node occupies STRIDE (28) Int32 slots.
 */
export class MultiTierTrie {
  constructor(initialCapacity = 16384) {
    this.capacity = initialCapacity;
    this.nodes = new Int32Array(initialCapacity * STRIDE);
    this.nodeCount = 1; // Node 0 = root
    this.nodes[SLOT_MIN_SUBTREE_TIER] = UNSET_TIER;
    this.wordCount = 0;
    this.tierCounts = { 1: 0, 2: 0, 3: 0 };
  }

  _allocNode() {
    if (this.nodeCount >= this.capacity) {
      const nextCapacity = this.capacity * 2;
      const grown = new Int32Array(nextCapacity * STRIDE);
      grown.set(this.nodes);
      this.nodes = grown;
      this.capacity = nextCapacity;
    }
    const id = this.nodeCount++;
    this.nodes[id * STRIDE + SLOT_MIN_SUBTREE_TIER] = UNSET_TIER;
    return id;
  }

  /**
   * Inserts a lowercase alphabetic word belonging to `tier` (1 = Easy, 2 = Medium, 3 = Hard).
   * If the word was already inserted at another tier, keeps the lowest (most accessible) tier id.
   */
  insert(word, tier) {
    if (!word || word.length < MIN_WORD_LENGTH) return false;
    let nodeId = 0;
    if (tier < this.nodes[SLOT_MIN_SUBTREE_TIER]) {
      this.nodes[SLOT_MIN_SUBTREE_TIER] = tier;
    }

    for (let i = 0; i < word.length; i++) {
      const chIdx = word.charCodeAt(i) - CHAR_CODE_A;
      if (chIdx < 0 || chIdx >= 26) return false;

      const slot = nodeId * STRIDE + chIdx;
      let childId = this.nodes[slot];
      if (childId === 0) {
        childId = this._allocNode();
        this.nodes[slot] = childId;
      }
      nodeId = childId;
      const minSlot = nodeId * STRIDE + SLOT_MIN_SUBTREE_TIER;
      if (tier < this.nodes[minSlot]) {
        this.nodes[minSlot] = tier;
      }
    }

    const termSlot = nodeId * STRIDE + SLOT_TERMINAL_TIER;
    const prevTier = this.nodes[termSlot];
    if (prevTier === 0) {
      this.nodes[termSlot] = tier;
      this.wordCount += 1;
      if (this.tierCounts[tier] !== undefined) {
        this.tierCounts[tier] += 1;
      }
      return true;
    } else if (tier < prevTier) {
      if (this.tierCounts[prevTier] !== undefined) this.tierCounts[prevTier] -= 1;
      this.nodes[termSlot] = tier;
      if (this.tierCounts[tier] !== undefined) this.tierCounts[tier] += 1;
      return true;
    }
    return false;
  }

  /**
   * Returns 0 if the word is not in any tier, or 1/2/3 indicating its minimum tier.
   */
  lookupTier(word) {
    if (!word || word.length < MIN_WORD_LENGTH) return 0;
    let nodeId = 0;
    for (let i = 0; i < word.length; i++) {
      const chIdx = word.charCodeAt(i) - CHAR_CODE_A;
      if (chIdx < 0 || chIdx >= 26) return 0;
      const childId = this.nodes[nodeId * STRIDE + chIdx];
      if (childId === 0) return 0;
      nodeId = childId;
    }
    return this.nodes[nodeId * STRIDE + SLOT_TERMINAL_TIER];
  }

  /**
   * Checks whether `word` is valid under the requested difficulty tier (`maxTier` = 1, 2, or 3).
   */
  isValidForTier(word, maxTier) {
    const tier = this.lookupTier(word);
    return tier > 0 && tier <= maxTier;
  }

  /**
   * Trims unused capacity after loading completes so memory stays tight.
   */
  compact() {
    const exactLength = this.nodeCount * STRIDE;
    if (this.nodes.length > exactLength) {
      this.nodes = this.nodes.slice(0, exactLength);
      this.capacity = this.nodeCount;
    }
  }

  /**
   * Decodes a front-coded lexicon string (<tier><2-digit-lcp><suffix> per line) into a MultiTierTrie.
   */
  static fromFrontCodedText(text) {
    const trie = new MultiTierTrie(65536);
    const len = text.length;
    let prev = "";
    let i = 0;

    while (i < len) {
      // Skip blank lines or CR/LF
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
          trie.insert(word, tier);
        }
        prev = word;
      }
      i = lineEnd + 1;
    }

    trie.compact();
    return trie;
  }

  /**
   * Builds a MultiTierTrie directly from plain-text word arrays per tier.
   * Allows independent tier modification without pre-compilation.
   */
  static fromTierWordLists({ easy = [], medium = [], hard = [] }) {
    const trie = new MultiTierTrie(65536);
    for (const w of hard) trie.insert(w.trim().toLowerCase(), 3);
    for (const w of medium) trie.insert(w.trim().toLowerCase(), 2);
    for (const w of easy) trie.insert(w.trim().toLowerCase(), 1);
    trie.compact();
    return trie;
  }
}

/**
 * Solves a board for all valid words belonging to `tier <= maxTier`.
 * Returns a Map<string, number[]> where each entry maps a valid word to one touching-cell path.
 */
export function solveBoard(trie, board, maxTier = 3, gridSize = DEFAULT_GRID_SIZE) {
  const totalCells = gridSize * gridSize;
  if (!Array.isArray(board) || board.length !== totalCells) {
    throw new Error(`Expected board of ${totalCells} letters for ${gridSize}x${gridSize} grid.`);
  }

  const nodes = trie.nodes;
  const neighborsList = getNeighbors(gridSize);
  const boardCharIndices = new Int8Array(totalCells);
  for (let i = 0; i < totalCells; i++) {
    const code = board[i].toLowerCase().charCodeAt(0) - CHAR_CODE_A;
    boardCharIndices[i] = code >= 0 && code < 26 ? code : -1;
  }

  const foundWords = new Map();
  const visited = new Uint8Array(totalCells);
  const pathStack = new Int16Array(totalCells);
  const charStack = new Array(totalCells);

  function dfs(cellIdx, nodeId, depth) {
    const baseOffset = nodeId * STRIDE;
    const termTier = nodes[baseOffset + SLOT_TERMINAL_TIER];
    if (termTier > 0 && termTier <= maxTier && depth >= MIN_WORD_LENGTH) {
      const word = charStack.slice(0, depth).join("");
      if (!foundWords.has(word)) {
        const path = new Array(depth);
        for (let k = 0; k < depth; k++) path[k] = pathStack[k];
        foundWords.set(word, path);
      }
    }

    const neighbors = neighborsList[cellIdx];
    for (let i = 0; i < neighbors.length; i++) {
      const nextIdx = neighbors[i];
      if (visited[nextIdx]) continue;

      const chIdx = boardCharIndices[nextIdx];
      if (chIdx < 0) continue;

      const childId = nodes[baseOffset + chIdx];
      if (childId === 0) continue;

      // Tier-aware prefix pruning: stop if no word in this subtree belongs to <= maxTier
      if (nodes[childId * STRIDE + SLOT_MIN_SUBTREE_TIER] > maxTier) continue;

      visited[nextIdx] = 1;
      pathStack[depth] = nextIdx;
      charStack[depth] = board[nextIdx];
      dfs(nextIdx, childId, depth + 1);
      visited[nextIdx] = 0;
    }
  }

  for (let startIdx = 0; startIdx < totalCells; startIdx++) {
    const chIdx = boardCharIndices[startIdx];
    if (chIdx < 0) continue;

    const firstNode = nodes[chIdx]; // Root is node 0 (offset 0)
    if (firstNode === 0) continue;
    if (nodes[firstNode * STRIDE + SLOT_MIN_SUBTREE_TIER] > maxTier) continue;

    visited[startIdx] = 1;
    pathStack[0] = startIdx;
    charStack[0] = board[startIdx];
    dfs(startIdx, firstNode, 1);
    visited[startIdx] = 0;
  }

  return foundWords;
}

function pickRandomLetter() {
  const target = Math.random() * TOTAL_LETTER_WEIGHT;
  for (let i = 0; i < CUMULATIVE_WEIGHTS.length; i++) {
    if (target <= CUMULATIVE_WEIGHTS[i].threshold) {
      return CUMULATIVE_WEIGHTS[i].letter;
    }
  }
  return "e";
}

/**
 * Creates a random board with balanced vowel count so boards stay playable and rich.
 */
export function createRandomBoard(gridSize = DEFAULT_GRID_SIZE) {
  const totalCells = gridSize * gridSize;
  const minVowels = Math.max(2, Math.floor(totalCells * 0.31)); // >= 5 vowels for 4x4
  const maxVowels = Math.ceil(totalCells * 0.45);              // <= 7 or 8 vowels for 4x4

  for (let tries = 0; tries < 25; tries++) {
    const board = new Array(totalCells);
    let vowelCount = 0;
    for (let i = 0; i < totalCells; i++) {
      const ch = pickRandomLetter();
      board[i] = ch;
      if (VOWELS.has(ch)) vowelCount++;
    }
    if (vowelCount >= minVowels && vowelCount <= maxVowels) {
      return board;
    }
  }

  // Fallback if 25 draws missed the range
  const fallback = new Array(totalCells);
  for (let i = 0; i < totalCells; i++) fallback[i] = pickRandomLetter();
  return fallback;
}

/**
 * Generates and solves candidate boards for the given difficulty tier until
 * `words.size >= minBoardWords` (or returns the richest board found within `maxAttempts`).
 */
export function generateBoard(
  trie,
  difficulty = "easy",
  tierConfig = DEFAULT_TIER_CONFIG,
  { gridSize = DEFAULT_GRID_SIZE, maxAttempts = 250 } = {}
) {
  const cfg = tierConfig[difficulty] || tierConfig.easy;
  const maxTier = cfg.id;
  const minBoardWords = cfg.minBoardWords;

  let bestBoard = null;
  let bestSolution = null;
  let bestCount = -1;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts = attempt;
    const candidate = createRandomBoard(gridSize);
    const solution = solveBoard(trie, candidate, maxTier, gridSize);
    const count = solution.size;

    if (count > bestCount) {
      bestCount = count;
      bestBoard = candidate;
      bestSolution = solution;
    }

    if (count >= minBoardWords) {
      return {
        board: candidate,
        words: solution,
        difficulty,
        maxTier,
        attempts,
        metMinimum: true,
        minBoardWords
      };
    }
  }

  return {
    board: bestBoard,
    words: bestSolution,
    difficulty,
    maxTier,
    attempts,
    metMinimum: false,
    minBoardWords
  };
}
