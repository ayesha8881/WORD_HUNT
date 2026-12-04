/**
 * js/engine/engine-client.js
 *
 * Promise-based client facade over the WordHunt Web Worker, with automatic
 * main-thread fallback when module Web Workers are unavailable.
 */

import {
  DEFAULT_GRID_SIZE,
  DEFAULT_TIER_CONFIG,
  MultiTierTrie,
  generateBoard as localGenerateBoard,
  solveBoard as localSolveBoard
} from "./trie-engine.js";

export class WordEngineClient {
  constructor() {
    this.worker = null;
    this.nextId = 1;
    this.pending = new Map();
    this.metadata = null;

    // Fallback state if Worker cannot be created
    this.fallbackTrie = null;
    this.tierConfig = DEFAULT_TIER_CONFIG;
    this.vocabStats = null;
  }

  async init() {
    if (typeof Worker !== "undefined") {
      try {
        const workerUrl = new URL("./solver.worker.js", import.meta.url);
        this.worker = new Worker(workerUrl, { type: "module" });
        this.worker.addEventListener("message", (event) => {
          const { id, ok, result, error } = event.data;
          const resolver = this.pending.get(id);
          if (!resolver) return;
          this.pending.delete(id);
          if (ok) resolver.resolve(result);
          else resolver.reject(new Error(error));
        });
        this.worker.addEventListener("error", (err) => {
          for (const resolver of this.pending.values()) {
            resolver.reject(new Error(err.message || "Worker execution error"));
          }
          this.pending.clear();
        });

        this.metadata = await this._rpc("init", {
          lexiconUrl: new URL("../../data/lexicon.txt", import.meta.url).href,
          configUrl: new URL("../../data/vocab-config.json", import.meta.url).href,
          statsUrl: new URL("../../data/vocab-stats.json", import.meta.url).href
        });
        this.tierConfig = this.metadata.tierConfig || DEFAULT_TIER_CONFIG;
        this.vocabStats = this.metadata.vocabStats || null;
        return this.metadata;
      } catch (_workerErr) {
        if (this.worker) {
          this.worker.terminate();
          this.worker = null;
        }
      }
    }

    // Transparent main-thread fallback
    const startMs = performance.now();
    const [lexResp, cfgResp, statsResp] = await Promise.all([
      fetch("data/lexicon.txt"),
      fetch("data/vocab-config.json").catch(() => null),
      fetch("data/vocab-stats.json").catch(() => null)
    ]);
    if (!lexResp.ok) {
      throw new Error(`Failed to load data/lexicon.txt (HTTP ${lexResp.status})`);
    }
    if (cfgResp && cfgResp.ok) {
      const cfg = await cfgResp.json();
      if (cfg && cfg.tiers) this.tierConfig = cfg.tiers;
    }
    if (statsResp && statsResp.ok) {
      this.vocabStats = await statsResp.json();
    }
    const text = await lexResp.text();
    this.fallbackTrie = MultiTierTrie.fromFrontCodedText(text);
    const loadMs = Math.round((performance.now() - startMs) * 10) / 10;

    this.metadata = {
      ready: true,
      loadMs,
      wordCount: this.fallbackTrie.wordCount,
      nodeCount: this.fallbackTrie.nodeCount,
      tierConfig: this.tierConfig,
      vocabStats: this.vocabStats,
      mode: "main-thread-fallback"
    };
    return this.metadata;
  }

  _rpc(type, payload) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, type, payload });
    });
  }

  async generateBoard(difficulty = "easy", gridSize = DEFAULT_GRID_SIZE) {
    if (this.worker) {
      const res = await this._rpc("generateBoard", { difficulty, gridSize });
      return {
        ...res,
        words: new Map(res.entries)
      };
    }

    const startMs = performance.now();
    const res = localGenerateBoard(this.fallbackTrie, difficulty, this.tierConfig, { gridSize });
    return {
      ...res,
      solveMs: Math.round((performance.now() - startMs) * 10) / 10
    };
  }

  async solveBoard(board, difficulty = "easy", gridSize = DEFAULT_GRID_SIZE) {
    if (this.worker) {
      const res = await this._rpc("solveBoard", { board, difficulty, gridSize });
      return new Map(res.entries);
    }
    const maxTier = (this.tierConfig[difficulty] || this.tierConfig.easy).id;
    return localSolveBoard(this.fallbackTrie, board, maxTier, gridSize);
  }

  async validateWord(word, difficulty = "easy") {
    const normalized = String(word || "").trim().toLowerCase();
    if (this.worker) {
      return this._rpc("validateWord", { word: normalized, difficulty });
    }
    const maxTier = (this.tierConfig[difficulty] || this.tierConfig.easy).id;
    const wordTier = this.fallbackTrie.lookupTier(normalized);
    return {
      word: normalized,
      wordTier,
      maxTier,
      isValidInTier: wordTier > 0 && wordTier <= maxTier,
      isValidInHigherTier: wordTier > maxTier
    };
  }
}
