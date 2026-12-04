/**
 * js/engine/scoring.js
 * Pure scoring rules for WordHunt, shared by the solver, live submission,
 * and end-of-round summary calculations.
 */

export const MIN_WORD_LENGTH = 3;

const SCORE_BY_LENGTH = [0, 0, 0, 1, 1, 2, 3, 5];
const MAX_LENGTH_SCORE = 11;

/**
 * Computes points for a valid word based on standard WordHunt length rules:
 * 3-4 = 1, 5 = 2, 6 = 3, 7 = 5, 8+ = 11.
 */
export function scoreWord(word) {
  const len = typeof word === "string" ? word.length : 0;
  if (len < MIN_WORD_LENGTH) return 0;
  if (len < SCORE_BY_LENGTH.length) return SCORE_BY_LENGTH[len];
  return MAX_LENGTH_SCORE;
}

/**
 * Computes the total possible score across a collection of words.
 */
export function computeTotalScore(words) {
  let total = 0;
  for (const word of words) {
    total += scoreWord(word);
  }
  return total;
}
