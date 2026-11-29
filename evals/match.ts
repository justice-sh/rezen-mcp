import type { Fact } from "./truth.js";

/**
 * Finding facts in an answer (spec section 9.3). The matching is lexical on purpose: it is
 * cheap, repeatable and needs no second model, and its limits are written down in the spec.
 */

/**
 * The most words the terms of one alternative may span, counting from the first to the last
 * (so a student's name and their total must sit within a short stretch of text). Too small
 * and a wordy sentence fails; too large and a number belonging to the next student passes.
 */
export const PROXIMITY_WORDS = 10;

/** A run of words in the answer, by index, both ends included. */
export interface Span {
  start: number;
  end: number;
}

// Letters, digits and underscores, so IDs such as sch_demo_a_c2_s8 are one word. A single
// apostrophe or dot between two of them stays inside the word (can't, 70.5), so 70.5 is not 70.
const WORD = /[\p{L}\p{N}_]+(?:['.][\p{L}\p{N}_]+)*/gu;

/** Splits text into words: curly apostrophes made straight, a trailing 's dropped. */
export function tokenize(text: string): string[] {
  return [...text.replaceAll("\u2019", "'").matchAll(WORD)].map((m) => m[0].replace(/'s$/i, ""));
}

/** Case does not matter, except for a single letter: grade "A" must not match the word "a". */
function sameWord(term: string, word: string): boolean {
  if (term.length === 1 && /\p{L}/u.test(term)) return term === word;
  return term.toLowerCase() === word.toLowerCase();
}

function termSpans(term: readonly string[], words: readonly string[]): Span[] {
  const spans: Span[] = [];
  if (term.length === 0) return spans;
  for (let i = 0; i + term.length <= words.length; i++) {
    if (term.every((t, j) => sameWord(t, words[i + j] as string))) {
      spans.push({ start: i, end: i + term.length - 1 });
    }
  }
  return spans;
}

/** Every way the terms of one alternative appear together within `proximity` words. */
function alternativeSpans(terms: readonly string[], words: readonly string[], proximity: number) {
  const perTerm = terms.map((t) => termSpans(tokenize(t), words));
  const found: Span[] = [];
  if (perTerm.length === 0 || perTerm.some((spans) => spans.length === 0)) return found;
  const pick = (index: number, chosen: readonly Span[]): void => {
    if (index === perTerm.length) {
      const start = Math.min(...chosen.map((s) => s.start));
      const end = Math.max(...chosen.map((s) => s.end));
      if (end - start + 1 <= proximity) found.push({ start, end });
      return;
    }
    for (const span of perTerm[index] as Span[]) {
      // Two terms may not share a word: "Primary 3" and "3" need two 3s.
      if (chosen.some((c) => span.start <= c.end && c.start <= span.end)) continue;
      pick(index + 1, [...chosen, span]);
    }
  };
  pick(0, []);
  return found;
}

/** Where a fact is met in the answer's words, earliest first. Empty when it is not met. */
export function findFact(
  fact: Fact,
  words: readonly string[],
  proximity: number = PROXIMITY_WORDS,
): Span[] {
  return fact.anyOf
    .flatMap((terms) => alternativeSpans(terms, words, proximity))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Checks that the facts appear in this order somewhere in the answer. Returns the index of the
 * first fact that cannot be placed after the one before it, or -1 when the order holds.
 */
export function firstOutOfOrder(
  facts: readonly Fact[],
  words: readonly string[],
  proximity: number = PROXIMITY_WORDS,
): number {
  let after = -1;
  for (const [index, fact] of facts.entries()) {
    const later = findFact(fact, words, proximity).filter((s) => s.start > after);
    const next = later.reduce<Span | undefined>(
      (best, s) => (best === undefined || s.end < best.end ? s : best),
      undefined,
    );
    if (next === undefined) return index;
    after = next.end;
  }
  return -1;
}
