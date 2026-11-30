import { CaseError } from "../evals/case.js";
import { DEFAULT_CASES_DIR, evalDataset } from "../evals/config.js";
import { verifyDatabaseMatchesDataset } from "../evals/dataset-check.js";
import { EvalError } from "../evals/errors.js";
import { loadCaseFiles, resolveCases } from "../evals/load.js";
import { getModel, modelNames } from "../evals/models.js";
import { describeCaseRun, runCases } from "../evals/runner.js";
import { storeSessions } from "../evals/session.js";
import { getConfig } from "../src/config/index.js";
import { scopeToSchool } from "../src/data/school-repository.js";
import { openDataStore } from "../src/data/store.js";

// Usage: pnpm evals --model <name> [path to a .jsonl file or a folder] [--case <id>]
// Runs the cases against the real server on the app's database (run `pnpm pre-deploy` first).
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const value = (flag: string): string | undefined => {
    const at = args.indexOf(flag);
    if (at === -1) return undefined;
    const next = args[at + 1];
    if (next === undefined || next.startsWith("--")) throw new EvalError(`${flag} needs a value`);
    return next;
  };
  const modelName = value("--model");
  if (modelName === undefined) {
    throw new EvalError(
      `--model is required; the available models are: ${modelNames().join(", ")}`,
    );
  }
  const only = value("--case");
  const flagValues = new Set([modelName, only]);
  const path = args.find((a) => !a.startsWith("--") && !flagValues.has(a)) ?? DEFAULT_CASES_DIR;

  const model = getModel(modelName);
  const dataset = evalDataset();
  let cases = resolveCases(await loadCaseFiles(path), dataset);
  if (only !== undefined) cases = cases.filter((c) => c.id === only);
  if (cases.length === 0) {
    throw new EvalError(
      `no cases to run in ${path}${only === undefined ? "" : ` with id "${only}"`}; ` +
        "the real cases come in later slices, evals/examples/sample-cases.jsonl has the format examples",
    );
  }

  const store = await openDataStore(getConfig());
  try {
    for (const schoolId of new Set(cases.map((c) => c.school.id))) {
      await verifyDatabaseMatchesDataset(
        scopeToSchool(store.repositoryFor(schoolId), schoolId),
        dataset,
      );
    }
    console.log(`Running ${cases.length} case(s) with ${model.id} on ${store.description}`);
    const runs = await runCases(cases, { model, sessions: storeSessions(store) }, {}, (run) =>
      console.log(describeCaseRun(run)),
    );
    const passed = runs.filter((r) => r.outcome.ok && r.outcome.score.passed).length;
    const errors = runs.filter((r) => !r.outcome.ok).length;
    console.log(`\n${passed}/${runs.length} passed, ${errors} model error(s).`);
  } finally {
    await store.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof CaseError || error instanceof EvalError ? error.message : error);
  process.exit(1);
});
