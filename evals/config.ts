import { generateDataset } from "../src/data/synthetic.js";
import type { Dataset } from "../src/data/types.js";

/**
 * The dataset seed every eval run and every expected answer is built from (spec section 9).
 * Change it and every case's expected answer changes with it, so it lives in one place.
 */
export const EVAL_DATASET_SEED = 42;

/** Where the real cases live. The format examples are in `evals/examples/`. */
export const DEFAULT_CASES_DIR = "evals/cases";

/** The dataset the evals run against: deterministic, synthetic, and the same on every machine. */
export function evalDataset(): Dataset {
  return generateDataset({ seed: EVAL_DATASET_SEED });
}
