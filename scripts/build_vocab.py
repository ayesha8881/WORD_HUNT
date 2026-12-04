#!/usr/bin/env python3
"""
scripts/build_vocab.py

Builds the tiered WordHunt vocabulary datasets from real linguistic sources:
  1. ENABLE lexicon (words.txt) — curated base English inflections without acronyms or proper-only entries
  2. Princeton WordNet (nltk.corpus.wordnet) — lexical + morphological validation across N/V/ADJ/ADV
  3. English closed-class function words (/usr/share/dict/connectives) — pronouns, prepositions, modals, conjunctions
  4. wordfreq (Zipf frequency database) — corpus-backed usage frequency for Easy / Medium / Hard tiers

Outputs:
  - data/tiers/easy.txt
  - data/tiers/medium.txt
  - data/tiers/hard.txt
  - data/lexicon.txt       (compact front-coded unified multi-tier lexicon: <tier><lcp2><suffix>)
  - data/vocab-stats.json  (auditable counts and configuration snapshot)

Usage:
  python3 scripts/build_vocab.py                 # Full build from linguistic datasets
  python3 scripts/build_vocab.py --compile-only  # Recompile data/lexicon.txt from edited data/tiers/*.txt
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "data" / "vocab-config.json"
TIERS_DIR = ROOT / "data" / "tiers"
LEXICON_PATH = ROOT / "data" / "lexicon.txt"
STATS_PATH = ROOT / "data" / "vocab-stats.json"


def load_config() -> dict:
    with CONFIG_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def encode_front_coded(word_to_tier: dict[str, int]) -> str:
    """
    Encodes sorted (word -> min_tier_id) pairs using prefix front-coding:
      <tier_digit><2-digit base-36 LCP length><suffix>
    Wait: base-10 2-digit LCP (00..99) is plenty since English words here are < 45 chars,
    and trivially parsed in JavaScript with zero base conversion overhead.
    """
    lines: list[str] = []
    prev = ""
    for word in sorted(word_to_tier.keys()):
        tier = word_to_tier[word]
        lcp = 0
        limit = min(len(prev), len(word), 99)
        while lcp < limit and prev[lcp] == word[lcp]:
            lcp += 1
        lines.append(f"{tier}{lcp:02d}{word[lcp:]}")
        prev = word
    return "\n".join(lines) + "\n"


def compile_from_tier_files(config: dict) -> None:
    """Recompiles data/lexicon.txt and data/vocab-stats.json directly from data/tiers/*.txt."""
    tier_words: dict[str, list[str]] = {}
    word_to_tier: dict[str, int] = {}

    # Process from hardest (3) to easiest (1) so each word stores the lowest tier id where it appears
    ordered_tiers = sorted(config["tiers"].items(), key=lambda kv: -kv[1]["id"])
    for tier_name, tier_cfg in ordered_tiers:
        tier_path = TIERS_DIR / f"{tier_name}.txt"
        if not tier_path.exists():
            raise FileNotFoundError(f"Missing tier file: {tier_path}")
        words = sorted({
            line.strip().lower()
            for line in tier_path.read_text(encoding="utf-8").splitlines()
            if line.strip() and line.strip().isalpha()
        })
        tier_words[tier_name] = words
        for w in words:
            word_to_tier[w] = tier_cfg["id"]

    encoded = encode_front_coded(word_to_tier)
    LEXICON_PATH.write_text(encoded, encoding="utf-8")

    stats = {
        "version": config["version"],
        "mode": "compiled-from-tier-files",
        "minWordLength": config["minWordLength"],
        "totalUniqueWords": len(word_to_tier),
        "lexiconBytes": len(encoded.encode("utf-8")),
        "tiers": {
            name: {
                "id": cfg["id"],
                "label": cfg["label"],
                "description": cfg["description"],
                "minBoardWords": cfg["minBoardWords"],
                "wordCount": len(tier_words[name]),
            }
            for name, cfg in config["tiers"].items()
        },
    }
    STATS_PATH.write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    print(f"Compiled {len(word_to_tier)} unique words -> {LEXICON_PATH} ({stats['lexiconBytes']} bytes)")


def build_from_linguistic_sources(config: dict) -> None:
    try:
        from nltk.corpus import wordnet as wn
        from wordfreq import zipf_frequency
    except ImportError as exc:
        print(
            f"ERROR: Missing linguistic package ({exc}). Install with:\n"
            "  pip3 install --user wordfreq nltk\n"
            "  python3 -c 'import nltk; nltk.download(\"wordnet\")'\n"
            "Or run with --compile-only if data/tiers/*.txt already exist.",
            file=sys.stderr,
        )
        sys.exit(1)

    min_len = int(config["minWordLength"])
    base_path = ROOT / config["sources"]["baseLexicon"]
    connectives_path = Path(config["sources"]["connectives"])

    enable_words = sorted({
        line.strip().lower()
        for line in base_path.read_text(encoding="utf-8").splitlines()
        if len(line.strip()) >= min_len and line.strip().isalpha()
    })

    if connectives_path.exists():
        connectives = {
            line.strip().lower()
            for line in connectives_path.read_text(encoding="utf-8").splitlines()
            if len(line.strip()) >= min_len and line.strip().isalpha()
        }
    else:
        # Transparent minimal closed-class fallback if BSD connectives file is absent
        connectives = {
            "all", "and", "any", "are", "because", "been", "being", "both", "but",
            "can", "could", "did", "does", "each", "either", "every", "few", "for",
            "from", "had", "has", "have", "her", "hers", "him", "his", "how",
            "into", "its", "many", "may", "might", "more", "most", "much", "must",
            "neither", "nor", "not", "off", "one", "only", "other", "our", "ours",
            "out", "over", "own", "same", "shall", "she", "should", "since", "some",
            "such", "than", "that", "the", "their", "theirs", "them", "then", "there",
            "these", "they", "this", "those", "though", "through", "thus", "too",
            "under", "until", "very", "was", "were", "what", "when", "where", "which",
            "while", "who", "whom", "whose", "why", "will", "with", "within", "without",
            "would", "you", "your", "yours",
        }

    # Build lowercase, non-instance, non-abbreviation lemma index from WordNet with SemCor counts
    lemma_semcor: dict[str, dict[str, int]] = {}
    for pos in (wn.NOUN, wn.VERB, wn.ADJ, wn.ADV):
        pos_map: dict[str, int] = {}
        for syn in wn.all_synsets(pos=pos):
            if syn.instance_hypernyms():
                continue
            for lem in syn.lemmas():
                name = lem.name()
                if name.isalpha() and name[0].islower():
                    pos_map[name] = pos_map.get(name, 0) + lem.count()
        lemma_semcor[pos] = pos_map

    # Track words that appear as proper-noun instance_hypernyms in WordNet
    instance_proper_words: set[str] = set()
    for syn in wn.all_synsets():
        if syn.instance_hypernyms():
            for lem in syn.lemmas():
                name = lem.name().lower()
                if name.isalpha():
                    instance_proper_words.add(name)

    def validate_word(word: str) -> tuple[bool, int, bool]:
        if word in connectives:
            return True, 100, False

        is_valid = False
        best_semcor = 0
        for pos in (wn.NOUN, wn.VERB, wn.ADJ, wn.ADV):
            if word in lemma_semcor[pos]:
                is_valid = True
                best_semcor = max(best_semcor, lemma_semcor[pos][word])
            base = wn.morphy(word, pos)
            if base and base in lemma_semcor[pos]:
                is_valid = True
                best_semcor = max(best_semcor, lemma_semcor[pos][base])
            if word.endswith("s") and len(word) > 3 and word[:-1] in lemma_semcor[pos]:
                best_semcor = max(best_semcor, lemma_semcor[pos][word[:-1]])

        return is_valid, best_semcor, (word in instance_proper_words)

    validated: list[tuple[str, float, int, bool]] = []
    rejected_count = 0
    for w in enable_words:
        ok, semcor_cnt, is_inst = validate_word(w)
        if not ok:
            rejected_count += 1
            continue
        zipf = float(zipf_frequency(w, "en"))
        validated.append((w, zipf, semcor_cnt, is_inst))

    TIERS_DIR.mkdir(parents=True, exist_ok=True)
    tier_lists: dict[str, list[str]] = {}
    word_to_tier: dict[str, int] = {}

    # Assign words to independent tier files, and record minimum tier id for unified lexicon
    ordered_tiers = sorted(config["tiers"].items(), key=lambda kv: -kv[1]["id"])
    for tier_name, tier_cfg in ordered_tiers:
        min_zipf = float(tier_cfg["minZipf"])
        demote_homographs = bool(tier_cfg.get("demoteProperHomographsWithoutSemCor", False))
        selected: list[str] = []
        for w, zipf, semcor_cnt, is_inst in validated:
            if zipf < min_zipf:
                continue
            if demote_homographs and is_inst and semcor_cnt == 0:
                continue
            selected.append(w)
            word_to_tier[w] = tier_cfg["id"]

        tier_lists[tier_name] = selected
        (TIERS_DIR / f"{tier_name}.txt").write_text("\n".join(selected) + "\n", encoding="utf-8")

    encoded = encode_front_coded(word_to_tier)
    LEXICON_PATH.write_text(encoded, encoding="utf-8")

    stats = {
        "version": config["version"],
        "mode": "wordnet-wordfreq-pipeline",
        "minWordLength": min_len,
        "baseEnableCount": len(enable_words),
        "wordnetValidatedCount": len(validated),
        "rejectedByLinguisticFilter": rejected_count,
        "totalUniqueWords": len(word_to_tier),
        "lexiconBytes": len(encoded.encode("utf-8")),
        "rawWordsTxtBytes": base_path.stat().st_size,
        "tiers": {
            name: {
                "id": cfg["id"],
                "label": cfg["label"],
                "description": cfg["description"],
                "minZipf": cfg["minZipf"],
                "minBoardWords": cfg["minBoardWords"],
                "wordCount": len(tier_lists[name]),
            }
            for name, cfg in config["tiers"].items()
        },
    }
    STATS_PATH.write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(stats, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description="Build tiered WordHunt vocabulary datasets.")
    parser.add_argument("--compile-only", action="store_true", help="Compile data/lexicon.txt from existing data/tiers/*.txt")
    args = parser.parse_args()

    config = load_config()
    if args.compile_only:
        compile_from_tier_files(config)
    else:
        build_from_linguistic_sources(config)


if __name__ == "__main__":
    main()
