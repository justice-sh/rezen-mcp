import { renderAnswerSheet } from "../evals/answer-sheet.js";
import { CaseError } from "../evals/case.js";
import { DEFAULT_CASES_DIR, EVAL_DATASET_SEED, evalDataset } from "../evals/config.js";
import { loadCaseFiles, resolveCases } from "../evals/load.js";

// Usage: pnpm evals:sheet [path to a .jsonl file or a folder] [--case <id>]
// Prints the answer sheet to stdout. It needs no database.
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = args.indexOf("--case");
  const only = flag === -1 ? undefined : args[flag + 1];
  if (flag !== -1 && only === undefined) throw new CaseError("--case needs a case id");
  const path =
    args.find((a, i) => !a.startsWith("--") && (flag === -1 || i !== flag + 1)) ??
    DEFAULT_CASES_DIR;

  const dataset = evalDataset();
  let cases = resolveCases(await loadCaseFiles(path), dataset);
  if (only !== undefined) {
    cases = cases.filter((c) => c.id === only);
    if (cases.length === 0) throw new CaseError(`no case with id "${only}" in ${path}`);
  }
  process.stdout.write(renderAnswerSheet(cases, dataset, EVAL_DATASET_SEED));
}

main().catch((error: unknown) => {
  console.error(error instanceof CaseError ? error.message : error);
  process.exit(1);
});
