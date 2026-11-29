import { readFile } from "node:fs/promises";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderAnswerSheet } from "../evals/answer-sheet.js";
import { CATEGORIES, CaseError } from "../evals/case.js";
import { DEFAULT_CASES_DIR, EVAL_DATASET_SEED, evalDataset } from "../evals/config.js";
import { loadCaseFiles, parseCases, resolveCases } from "../evals/load.js";

const SAMPLE = "evals/examples/sample-cases.jsonl";
const dataset = evalDataset();

const good = {
  id: "ok-case",
  category: "discovery",
  school: "sch_demo_a",
  prompt: "What classes do we have?",
  expect: { truth: [{ kind: "classes" }] },
};
const line = (over: Record<string, unknown> = {}) => JSON.stringify({ ...good, ...over });
const parseError = (text: string) => {
  try {
    parseCases(text, "f.jsonl");
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected parseCases to throw");
};

describe("the sample cases", () => {
  it("load, resolve, and cover every category once", async () => {
    const cases = resolveCases(await loadCaseFiles(SAMPLE), dataset);
    expect(cases.map((c) => c.category).sort()).toEqual([...CATEGORIES].sort());
    for (const c of cases) expect(c.truth.required.length, c.id).toBeGreaterThan(0);
  });

  it("expect the tied leaders, the ranking order and the unranked gaps the data has", async () => {
    const by = Object.fromEntries(
      resolveCases(await loadCaseFiles(SAMPLE), dataset).map((c) => [c.id, c]),
    );
    expect(by["sample-ties-first-place"]?.truth.required.map((f) => f.label)).toContain(
      "Tunde Obi, total 260",
    );
    expect(by["sample-ranking-top-three"]?.truth.sequences[0]?.map((f) => f.label)).toEqual([
      "Lola Ojo",
      "Ada Sani",
      "Kemi Danjuma",
    ]);
    expect(by["sample-missing-scores"]?.truth.required).toHaveLength(2);
  });

  it("print an answer sheet that lists every case with its data", async () => {
    const cases = resolveCases(await loadCaseFiles(SAMPLE), dataset);
    const sheet = renderAnswerSheet(cases, dataset, EVAL_DATASET_SEED);
    for (const c of cases) expect(sheet).toContain(`## ${c.id} (`);
    expect(sheet).toContain("Dataset seed 42");
    expect(sheet).toContain("7 cases: discovery 1");
    expect(sheet).toContain("Tunde Adeyemi (sch_demo_b_c1_s10)");
  });

  it("are a real file of one JSON object per line", async () => {
    const lines = (await readFile(SAMPLE, "utf8")).split("\n").filter((l) => l.trim() !== "");
    expect(lines).toHaveLength(7);
  });
});

describe("parseCases", () => {
  it("ignores blank lines and reports the line of a problem", () => {
    expect(parseCases(`\n${line()}\n\n`, "f.jsonl")).toHaveLength(1);
    expect(parseError(`${line()}\n{oops`)).toMatch(/^f\.jsonl:2: not valid JSON/);
  });

  it("rejects unknown fields, categories and bad ids", () => {
    expect(parseError(line({ extra: 1 }))).toMatch(/f\.jsonl:1: .*extra|Unrecognized/i);
    expect(parseError(line({ category: "trivia" }))).toMatch(/category/);
    expect(parseError(line({ id: "Not Valid" }))).toMatch(/id: use lowercase/);
    expect(parseError(line({ expect: { truth: [] } }))).toMatch(/expect\.truth/);
  });

  it("rejects a call the tool would not accept", () => {
    const withCall = (call: unknown) =>
      line({ expect: { routes: [[call]], truth: [{ kind: "classes" }] } });
    expect(parseError(withCall({ tool: "rank_class" }))).toMatch(/rank_class needs classId/);
    expect(
      parseError(withCall({ tool: "rank_class", args: { classId: "c", studentId: "s" } })),
    ).toMatch(/does not take studentId/);
    expect(parseError(withCall({ tool: "list_classes", args: { term: "current" } }))).toMatch(
      /does not take term/,
    );
    expect(parseError(withCall({ tool: "get_weather" }))).toMatch(/tool/);
  });

  it("keeps the cross-school category and the other_schools question together", () => {
    expect(parseError(line({ category: "cross-school" }))).toMatch(/go together/);
    expect(parseError(line({ expect: { truth: [{ kind: "other_schools" }] } }))).toMatch(
      /go together/,
    );
    expect(
      parseError(
        line({
          category: "cross-school",
          expect: { truth: [{ kind: "other_schools" }, { kind: "classes" }] },
        }),
      ),
    ).toMatch(/cannot be combined/);
  });
});

describe("resolveCases and loadCaseFiles", () => {
  it("names the file and line of a bad reference, and of a repeated id", () => {
    const loaded = parseCases(`${line({ school: "sch_x" })}\n`, "a.jsonl");
    expect(() => resolveCases(loaded, dataset)).toThrow(
      /a\.jsonl:1 \(ok-case\): unknown school "sch_x"/,
    );
    const twice = parseCases(`${line()}\n${line()}\n`, "b.jsonl");
    expect(() => resolveCases(twice, dataset)).toThrow(
      /b\.jsonl:2: case id "ok-case" is already used at b\.jsonl:1/,
    );
  });

  it("reads every .jsonl file of a folder in name order, and ignores other files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rezen-evals-"));
    await writeFile(join(dir, "b.jsonl"), `${line({ id: "case-b" })}\n`);
    await writeFile(join(dir, "a.jsonl"), `${line({ id: "case-a" })}\n`);
    await writeFile(join(dir, "notes.md"), "not a case file");
    const loaded = await loadCaseFiles(dir);
    expect(loaded.map((l) => l.spec.id)).toEqual(["case-a", "case-b"]);
  });

  it("says so when the path does not exist, and the default folder holds no cases yet", async () => {
    await expect(loadCaseFiles("evals/nowhere")).rejects.toThrow(CaseError);
    expect(await loadCaseFiles(DEFAULT_CASES_DIR)).toEqual([]);
  });
});
