/**
 * js/engine/solver.worker.js
 *
 * Dedicated Web Worker hosting the MultiTierTrie, board solver, and board generator
 * off the main UI thread so dictionary loading and board search never stall animations.
 */

import {
  DEFAULT_GRID_SIZE,
  DEFAULT_TIER_CONFIG,
  MultiTierTrie,
  generateBoard,
  solveBoard
} from "./trie-engine.js";

let trie = null;
let tierConfig = DEFAULT_TIER_CONFIG;
let vocabStats = null;

async function handleInit({ lexiconUrl = "../../data/lexicon.txt", configUrl = "../../data/vocab-config.json", statsUrl = "../../data/vocab-stats.json" }) {
  const startMs = performance.now();

  const [lexiconResp, configResp, statsResp] = await Promise.all([
    fetch(lexiconUrl),
    fetch(configUrl).catch(() => null),
    fetch(statsUrl).catch(() => null)
  ]);

  if (!lexiconResp.ok) {
    throw new Error(`Failed to load lexicon (${lexiconResp.status} ${lexiconResp.statusText})`);
  }

  if (configResp && configResp.ok) {
    const cfgJson = await configResp.json();
    if (cfgJson && cfgJson.tiers) {
      tierConfig = cfgJson.tiers;
    }
  }

  if (statsResp && statsResp.ok) {
    vocabStats = await statsResp.json();
  }

  const lexiconText = await lexiconResp.text();
  trie = MultiTierTrie.fromFrontCodedText(lexiconText);
  const loadMs = Math.round((performance.now() - startMs) * 10) / 10;

  return {
    ready: true,
    loadMs,
    wordCount: trie.wordCount,
    nodeCount: trie.nodeCount,
    tierConfig,
    vocabStats
  };
}

self.addEventListener("message", async (event) => {
  const { id, type, payload = {} } = event.data;
  try {
    let result;
    if (type === "init") {
      result = await handleInit(payload);
    } else if (!trie) {
      throw new Error("Word engine is not initialized yet.");
    } else if (type === "generateBoard") {
      const startMs = performance.now();
      const { difficulty = "easy", gridSize = DEFAULT_GRID_SIZE } = payload;
      const generated = generateBoard(trie, difficulty, tierConfig, { gridSize });
      const solveMs = Math.round((performance.now() - startMs) * 10) / 10;
      result = {
        board: generated.board,
        entries: Array.from(generated.words.entries()),
        difficulty: generated.difficulty,
        maxTier: generated.maxTier,
        attempts: generated.attempts,
        metMinimum: generated.metMinimum,
        minBoardWords: generated.minBoardWords,
        solveMs
      };
    } else if (type === "solveBoard") {
      const { board, difficulty = "easy", gridSize = DEFAULT_GRID_SIZE } = payload;
      const maxTier = (tierConfig[difficulty] || tierConfig.easy).id;
      const solved = solveBoard(trie, board, maxTier, gridSize);
      result = {
        entries: Array.from(solved.entries()),
        difficulty,
        maxTier
      };
    } else if (type === "validateWord") {
      const { word, difficulty = "easy" } = payload;
      const normalized = String(word || "").trim().toLowerCase();
      const maxTier = (tierConfig[difficulty] || tierConfig.easy).id;
      const wordTier = trie.lookupTier(normalized);
      result = {
        word: normalized,
        wordTier,
        maxTier,
        isValidInTier: wordTier > 0 && wordTier <= maxTier,
        isValidInHigherTier: wordTier > maxTier
      };
    } else {
      throw new Error(`Unknown worker action: ${type}`);
    }

    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
});
