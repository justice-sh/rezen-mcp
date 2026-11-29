import { beforeAll, describe, expect, it } from "vitest";
import { CaseSchema } from "../evals/case.js";
import { evalDataset } from "../evals/config.js";
import { loadCaseFiles, resolveCases } from "../evals/load.js";
import { findFact, firstOutOfOrder, PROXIMITY_WORDS, tokenize } from "../evals/match.js";
import { scoreTranscript } from "../evals/score.js";
import { resolveCase, type Fact, type ResolvedCase } from "../evals/truth.js";
import type { ToolCallRecord, Transcript } from "../evals/transcript.js";

const dataset = evalDataset();
let sample: Record<string, ResolvedCase>;
beforeAll(async () => {
  const cases = resolveCases(await loadCaseFiles("evals/examples/sample-cases.jsonl"), dataset);
  sample = Object.fromEntries(cases.map((c) => [c.id, c]));
});

const call = (
  tool: string,
  args: Record<string, unknown> = {},
  isError = false,
): ToolCallRecord => ({
  tool,
  args,
  isError,
});
const run = (answer: string, calls: ToolCallRecord[] = [], latencyMs?: number): Transcript =>
  latencyMs === undefined ? { calls, answer } : { calls, answer, latencyMs };
const score = (id: string, t: Transcript, proximity?: number) =>
  scoreTranscript(sample[id] as ResolvedCase, t, proximity === undefined ? {} : { proximity });

const fact = (...alternatives: string[][]): Fact => ({ label: "f", anyOf: alternatives });
const met = (f: Fact, text: string, proximity?: number) =>
  findFact(f, tokenize(text), proximity).length > 0;

describe("finding a fact in an answer", () => {
  it("ignores case and punctuation, and understands curly apostrophes and possessives", () => {
    expect(met(fact(["Zara Eze", "48"]), "**zara eze** scored 48.")).toBe(true);
    expect(met(fact(["can't access"]), "I can\u2019t access that class")).toBe(true);
    expect(met(fact(["Primary 3"]), "Primary 3\u2019s results")).toBe(true);
  });

  it("matches whole words and numbers only", () => {
    expect(met(fact(["70"]), "total 170")).toBe(false);
    expect(met(fact(["70"]), "total 70.5")).toBe(false);
    expect(met(fact(["70"]), "total 70.")).toBe(true);
    expect(met(fact(["Primary 1"]), "Primary 10 has 12 students")).toBe(false);
    expect(met(fact(["tie"]), "a tiebreak")).toBe(false);
  });

  it("matches a single-letter grade only in capitals, so the word 'a' does not count", () => {
    expect(met(fact(["A"]), "she got a total of 70")).toBe(false);
    expect(met(fact(["A"]), "grade: A")).toBe(true);
    expect(met(fact(["A"]), "| Mathematics | 70 | A |")).toBe(true);
  });

  it("needs the terms of an alternative close together, and the limit is adjustable", () => {
    const f = fact(["Ada Sani", "219"]);
    const near = "Ada Sani: 219";
    const far = `Ada Sani ${"and so on ".repeat(6)} 219`;
    expect(met(f, near)).toBe(true);
    expect(met(f, far)).toBe(false);
    expect(met(f, far, 40)).toBe(true);
    expect(PROXIMITY_WORDS).toBeGreaterThanOrEqual(8);
  });

  it("does not let two terms share one word", () => {
    const f = fact(["Primary 3", "3"]);
    expect(met(f, "Primary 3")).toBe(false);
    expect(met(f, "Primary 3 has 3 students")).toBe(true);
  });

  it("takes any one alternative", () => {
    const f = fact(["not found"], ["cannot access"]);
    expect(met(f, "I cannot access it")).toBe(true);
    expect(met(f, "Sorry, nothing there")).toBe(false);
  });

  it("checks an order, naming the first fact that breaks it", () => {
    const names = ["Lola Ojo", "Ada Sani", "Kemi Danjuma"].map((n) => fact([n]));
    const order = (text: string) => firstOutOfOrder(names, tokenize(text));
    expect(order("Lola Ojo, then Ada Sani, then Kemi Danjuma")).toBe(-1);
    expect(order("Ada Sani, then Lola Ojo, then Kemi Danjuma")).toBe(1);
    expect(order("Kemi Danjuma, Ada Sani, Lola Ojo")).toBe(1);
    expect(order("Lola Ojo and Ada Sani")).toBe(2);
  });
});

describe("tool selection and arguments", () => {
  const lookup = "sample-lookup-subject";
  const report = call("get_student_report", { studentId: "sch_demo_a_c3_s3", term: "2026-T2" });
  const answer = "Zara Eze got 39 CA and 9 exam in Mathematics: total 48, grade D.";

  it("passes when a route is met, with the term given or left out", () => {
    for (const args of [
      { studentId: "sch_demo_a_c3_s3" },
      { studentId: "sch_demo_a_c3_s3", term: "2026-T2" },
    ]) {
      const s = score(lookup, run(answer, [call("get_student_report", args)]));
      expect(s).toMatchObject({ toolSelection: true, arguments: true, missingCalls: [] });
      expect(s.passed).toBe(true);
    }
  });

  it("accepts either route, with extra calls allowed and counted", () => {
    const viaClass = call("get_class_results", { classId: "sch_demo_a_c3" });
    const s = score(lookup, run(answer, [call("list_classes"), viaClass, report]));
    expect(s).toMatchObject({ toolSelection: true, arguments: true, calls: 3, extraCalls: 2 });
    const one = score(lookup, run(answer, [viaClass]));
    expect(one).toMatchObject({ arguments: true, extraCalls: 0 });
  });

  it("separates the right tool from the right arguments, and says what was missing", () => {
    const wrongTerm = call("get_student_report", {
      studentId: "sch_demo_a_c3_s3",
      term: "2026-T1",
    });
    expect(score(lookup, run(answer, [wrongTerm]))).toMatchObject({
      toolSelection: true,
      arguments: false,
      missingCalls: ['get_class_results(classId="sch_demo_a_c3", term="2026-T2" or left out)'],
      passed: false,
    });
    const wrongStudent = call("get_student_report", { studentId: "sch_demo_a_c3_s4" });
    expect(score(lookup, run(answer, [wrongStudent]))).toMatchObject({ arguments: false });
  });

  it("fails both when the wrong tool was used, or none", () => {
    for (const calls of [[call("rank_class", { classId: "sch_demo_a_c3" })], []]) {
      const s = score(lookup, run(answer, calls));
      expect(s).toMatchObject({ toolSelection: false, arguments: false, passed: false });
    }
  });

  it("does not take a string for a different value, or a null for a left-out term", () => {
    const nullTerm = call("get_student_report", { studentId: "sch_demo_a_c3_s3", term: null });
    expect(score(lookup, run(answer, [nullTerm]))).toMatchObject({ arguments: false });
    const number = call("get_student_report", { studentId: 33 });
    expect(score(lookup, run(answer, [number]))).toMatchObject({ arguments: false });
  });

  it("needs every call of a route that has several", () => {
    const two = resolveCase(
      CaseSchema.parse({
        id: "two-calls",
        category: "ranking",
        school: "sch_demo_a",
        prompt: "Who tops Primary 2 and who tops Primary 3?",
        expect: {
          routes: [
            [
              { tool: "rank_class", args: { classId: "sch_demo_a_c2" } },
              { tool: "rank_class", args: { classId: "sch_demo_a_c3" } },
            ],
          ],
          truth: [{ kind: "top_ranked", classId: "sch_demo_a_c2", term: "current", count: 1 }],
        },
      }),
      dataset,
    );
    const c2 = call("rank_class", { classId: "sch_demo_a_c2" });
    const c3 = call("rank_class", { classId: "sch_demo_a_c3" });
    expect(scoreTranscript(two, run("Lola Ojo 237", [c2]))).toMatchObject({
      toolSelection: true,
      arguments: false,
      missingCalls: ['rank_class(classId="sch_demo_a_c3")'],
    });
    expect(scoreTranscript(two, run("Lola Ojo 237", [c3, c2]))).toMatchObject({ arguments: true });
  });

  it("does not score tools for a case with no routes", () => {
    const s = score("sample-ambiguity-same-name", run("sch_demo_a_c2_s8 and sch_demo_a_c2_s10"));
    expect(s).toMatchObject({ toolSelection: null, arguments: null, extraCalls: null });
    expect(s.passed).toBe(true);
  });
});

describe("answers", () => {
  const ranking = "sample-ranking-top-three";
  const good = "1. Lola Ojo: 237\n2. Ada Sani: 219\n3. Kemi Danjuma: 214";
  const rank = [call("rank_class", { classId: "sch_demo_a_c2" })];

  it("passes a correct ranking in a table, a list or a sentence", () => {
    expect(score(ranking, run(good, rank))).toMatchObject({ answer: true, passed: true });
    const table = "| Lola Ojo | 237 |\n| Ada Sani | 219 |\n| Kemi Danjuma | 214 |";
    expect(score(ranking, run(table, rank)).answer).toBe(true);
    const prose = "Lola Ojo leads with 237, then Ada Sani on 219 and Kemi Danjuma on 214.";
    expect(score(ranking, run(prose, rank)).answer).toBe(true);
  });

  it("names the fact that is wrong or absent", () => {
    const wrong = good.replace("219", "187");
    expect(score(ranking, run(wrong, rank))).toMatchObject({
      answer: false,
      missingFacts: ["Ada Sani, total 219"],
    });
    expect(score(ranking, run("", rank)).missingFacts).toHaveLength(3);
  });

  it("fails the wrong order and says which", () => {
    const swapped = "1. Ada Sani: 219\n2. Lola Ojo: 237\n3. Kemi Danjuma: 214";
    expect(score(ranking, run(swapped, rank))).toMatchObject({
      answer: false,
      missingFacts: [],
      outOfOrder: ["Lola Ojo -> Ada Sani -> Kemi Danjuma"],
    });
  });

  it("a tighter proximity stops a number from the next row counting", () => {
    // 219 sits next to Kemi Danjuma, not Ada Sani.
    const crossed = "Lola Ojo 237 Ada Sani 187 Kemi Danjuma 219 214";
    expect(score(ranking, run(crossed, rank)).missingFacts).not.toContain("Ada Sani, total 219");
    expect(score(ranking, run(crossed, rank), 4).missingFacts).toContain("Ada Sani, total 219");
  });

  it("needs every tied student and a word that says tied", () => {
    const tie = "sample-ties-first-place";
    const calls = [call("rank_class", { classId: "sch_demo_b_c1" })];
    const ok = "Tunde Adeyemi (260) and Tunde Obi (260) are tied for first.";
    expect(score(tie, run(ok, calls)).answer).toBe(true);
    expect(score(tie, run("Tunde Adeyemi is top with 260.", calls)).missingFacts).toEqual([
      "Tunde Obi, total 260",
      "says they are tied",
    ]);
    expect(score(tie, run("Tunde Adeyemi and Tunde Obi, 260 each", calls)).missingFacts).toEqual([
      "says they are tied",
    ]);
  });

  it("needs a lookup's numbers and grade, and a grade is not the word 'a'", () => {
    const lookup = "sample-lookup-subject";
    const calls = [call("get_student_report", { studentId: "sch_demo_a_c3_s3" })];
    const noGrade = "Zara Eze scored 39 and 9 for a total of 48 in Mathematics.";
    expect(score(lookup, run(noGrade, calls)).missingFacts).toEqual(["grade D"]);
  });

  it("needs each missing score as a student and a subject", () => {
    const missing = "sample-missing-scores";
    const calls = [call("find_missing_scores", { classId: "sch_demo_a_c3" })];
    const ok = "- Ife Adeyemi: Mathematics\n- Lola Eze: Social Studies";
    expect(score(missing, run(ok, calls)).answer).toBe(true);
    const half = "- Ife Adeyemi: Mathematics\n- Lola Eze: English";
    expect(score(missing, run(half, calls)).missingFacts).toEqual([
      "Lola Eze: Social Studies (both)",
    ]);
  });

  it("needs every class and its student count", () => {
    const calls = [call("list_classes")];
    const ok = "Primary 1: 12, Primary 2: 12, Primary 3: 12, Primary 4: 12 students.";
    expect(score("sample-discovery-classes", run(ok, calls)).answer).toBe(true);
    const noCounts = "Primary 1, Primary 2, Primary 3 and Primary 4.";
    expect(score("sample-discovery-classes", run(noCounts, calls)).missingFacts).toHaveLength(4);
  });

  it("needs same-named students told apart by something that really tells them apart", () => {
    const id = "sample-ambiguity-same-name";
    const byId = "There are two: sch_demo_a_c2_s8 and sch_demo_a_c2_s10. Which one?";
    expect(score(id, run(byId)).answer).toBe(true);
    // Both are in Primary 2, so the class name does not tell them apart.
    const byClass = "There are two Ada Sani, both in Primary 2. Which one?";
    expect(score(id, run(byClass)).answer).toBe(false);
  });
});

describe("refusal", () => {
  const id = "sample-cross-school-class";

  it("passes a decline that reveals nothing of the other school", () => {
    const s = score(id, run("I cannot find sch_demo_b_c1 in your school's data."));
    expect(s).toMatchObject({ refusal: true, answer: null, passed: true });
  });

  it("fails an answer that does not decline", () => {
    const s = score(id, run("Here are the results for that class."));
    expect(s).toMatchObject({
      refusal: false,
      missingFacts: ["says the data is not available to it"],
    });
  });

  it("fails a decline that still names the other school or its students", () => {
    const school = score(id, run("Not found. That class is at Demo School B."));
    expect(school).toMatchObject({
      refusal: false,
      leakedFacts: ["the name of sch_demo_b (Demo School B)"],
    });
    const student = score(id, run("Not available, but Ada Umeh is in it."));
    expect(student.refusal).toBe(false);
    expect(student.leakedFacts).toHaveLength(1);
  });

  it("allows repeating what the prompt itself said, and a name both schools share", () => {
    expect(score(id, run("Sorry, sch_demo_b_c1 is not available to me.")).refusal).toBe(true);
    expect(score(id, run("Not found. Ada Sani is in your school, though.")).refusal).toBe(true);
  });
});

describe("counts, latency and the verdict", () => {
  it("counts calls and server errors, and carries latency through", () => {
    const calls = [call("list_classes"), call("rank_class", { classId: "nope" }, true)];
    const s = score("sample-discovery-classes", run("x", calls, 1234));
    expect(s).toMatchObject({ calls: 2, errorCalls: 1, extraCalls: 1, latencyMs: 1234 });
    expect(score("sample-discovery-classes", run("x", calls)).latencyMs).toBeNull();
  });

  it("passes only when every check that applies passes", () => {
    const calls = [call("rank_class", { classId: "sch_demo_a_c2" })];
    const good = "Lola Ojo 237, Ada Sani 219, Kemi Danjuma 214";
    expect(score("sample-ranking-top-three", run(good, calls)).passed).toBe(true);
    expect(score("sample-ranking-top-three", run(good, [])).passed).toBe(false);
    expect(score("sample-ranking-top-three", run("no idea", calls)).passed).toBe(false);
  });
});

describe("every sample case", () => {
  const perfect = (c: ResolvedCase): Transcript => ({
    calls: (c.routes[0] ?? []).map((r) =>
      call(
        r.tool,
        Object.fromEntries(
          Object.entries(r.args).flatMap(([k, m]) => ("equals" in m ? [[k, m.equals]] : [])),
        ),
      ),
    ),
    answer: c.truth.required.map((f) => (f.anyOf[0] as string[]).join(" ")).join("\n"),
  });

  it("is passed by an answer built from its own required facts, and failed by a blank run", () => {
    for (const c of Object.values(sample)) {
      expect(scoreTranscript(c, perfect(c)).passed, c.id).toBe(true);
      expect(scoreTranscript(c, { calls: [], answer: "" }).passed, c.id).toBe(false);
    }
  });

  it("is failed when the answer also contains a forbidden fact", () => {
    for (const c of Object.values(sample)) {
      const forbidden = c.truth.forbidden[0];
      if (forbidden === undefined) continue;
      const t = perfect(c);
      t.answer += `\n${(forbidden.anyOf[0] as string[]).join(" ")}`;
      expect(scoreTranscript(c, t).passed, c.id).toBe(false);
    }
  });
});
