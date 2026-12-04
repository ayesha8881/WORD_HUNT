# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Casual word-puzzle players looking for a focused solo break.

## Product Purpose

Word Hunt is a single-player browser game where players find words in a 4 × 4 letter grid during a three-minute round. Success means making the current task and score easy to follow, keeping the board comfortable to use, and making the end-of-round word review useful.

## Positioning

Players form words by tracing touching squares, including diagonals, without reusing a square in the same word. Words are entered by typing rather than dragging across the board.

## Operating Context

Players choose Easy, Medium, or Hard, start a round, enter words in a text field, and can end a round early. At the end, they can compare found and missed words and select a word to see its route on the grid.

## Capabilities and Constraints

- The existing implementation uses plain HTML, CSS, and JavaScript.
- `index.html` loads `solver.js` and `game.js`. The active solver fetches `words.txt`, so the page must be served over HTTP rather than opened using `file://`.
- The active legacy solver requires at least 3 letters, counts each word once per round, scores 3–4 letters as 1 point, 5 as 2, 6 as 3, 7 as 5, and 8+ as 11, and uses board word-count thresholds of 150 / 100 / 50 for Easy / Medium / Hard.
- The newer modules under `js/engine/` and tier configuration under `data/` are not loaded by the current page. Their vocabulary and thresholds differ; do not treat them as current gameplay behavior.
- Preserve existing gameplay rules and behavior during UI work unless a concrete defect is identified and corrected narrowly.
- The round lasts three minutes. The game is single-player and has no login, backend, or multiplayer.

## Evidence on Hand

- The active dictionary is `words.txt`.
- Product and gameplay references are `README.md`, `SPEC.md`, `game.js`, and `solver.js`.
- No separate brand, logo, or customer evidence is present in the inspected project.

## Brand Commitments

The user-provided light and dark Word Hunt screenshots are the approved visual direction. Use the light screenshot's pale sage ground, dark teal type, warm ivory surfaces, and amber letter tiles for light mode; use the dark charcoal ground, warm ivory tiles, and coral route/action accents for dark mode. This supersedes the earlier pale-red-only palette preference. Provide an explicit, accessible way to switch modes.

## Product Principles

- Keep the grid and word-finding task central.
- Make round state, scoring, and feedback immediately understandable.
- Keep word entry quick and keyboard-friendly.
- Make found and missed words useful to review after a round.
- Preserve the established rules unless a gameplay change is explicitly approved.

## Accessibility & Inclusion

Keep controls operable by keyboard, expose status changes to assistive technology, provide visible focus, and preserve readable contrast and usable mobile layouts.
