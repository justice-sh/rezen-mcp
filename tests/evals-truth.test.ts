import { describe, expect, it } from "vitest";
import { CaseError, CaseSchema, type CaseSpec } from "../evals/case.js";
import { evalDataset } from "../evals/config.js";
import { scoreTranscript } from "../evals/score.js";
import { classRows, expectedGrade, resolveCase } from "../evals/truth.js";
import { computeStudentResult, rankStudents } from "../src/domain/grading.js";
import { CLASS_ID, SCHOOL_ID, edgeCaseDataset } from "./fixtures.js";

const dataset = evalDataset();
const edge = edgeCaseDataset();
const T1 = "2026-T1";

/** Builds a case from the parts that matter and checks it against the real schema. */
function make(truth: unknown[], extra: Record<string, unknown> = {}): CaseSpec {
  return CaseSchema.parse({
    id: "t",
    category: "ranking",
    school: SCHOOL_ID,
    prompt: "p",
    expect: { truth },
    ...extra,
  });
}
const resolveEdge = (truth: unknown[]) => resolveCase(make(truth), edge);
const labels = (facts: { label: string }[]) => facts.map((f) => f.label);

describe("the ground truth agrees with the grading code", () => {
  // The oracle does not import the grading code (evals/truth.ts), so this is the check
  // that the two independent implementations say the same thing about the whole dataset.
  for (const cls of dataset.classes) {
    for (const term of dataset.terms) {
      it(`${cls.id} in ${term}`, () => {
        const students = dataset.students.filter((s) => s.classId === cls.id);
        const scores = dataset.scores.filter((e) => e.term === term);
        const real = students.map((s) => computeStudentResult(s, dataset.subjects, scores));
        const { ranked } = rankStudents(real);
        const oracle = classRows(dataset, cls.id, term);

        for (const r of real) {
          const row = oracle.find((o) => o.student.id === r.studentId);
          expect(row, r.studentId).toBeDefined();
          expect(row?.total).toBe(r.total);
          expect(row?.missing.map((m) => m.subject)).toEqual(r.missingSubjects);
          expect(row?.subjects.map((s) => s.total)).toEqual(r.subjects.map((s) => s.total));
          expect(row?.missing.map((m) => m.component)).toEqual(
            r.subjects.flatMap((s) => (s.missing === null ? [] : [s.missing])),
          );
          for (const s of r.subjects) {
            if (s.total !== null) expect(expectedGrade(s.total)).toBe(s.grade);
          }
          expect(row?.position).toBe(
            ranked.find((x) => x.studentId === r.studentId)?.position ?? null,
          );
        }
      });
    }
  }
});

describe("expected answers on the hand-built edge dataset", () => {
  it("shares first place and skips the next position", () => {
    const rows = classRows(edge, CLASS_ID, T1);
    const pos = Object.fromEntries(rows.map((r) => [r.student.id, r.position]));
    expect(pos).toEqual({
      st_ada: 1,
      st_bola: 1,
      st_chi: 3,
      st_fola: 4,
      st_dayo: null,
      st_emeka: null,
    });
  });

  it("tie_group names both students and their shared total", () => {
    const t = resolveEdge([{ kind: "tie_group", classId: CLASS_ID, term: T1, position: 1 }]).truth;
    expect(labels(t.required)).toEqual([
      "Ada Okoro, total 160",
      "Bola Eze, total 160",
      "says they are tied",
    ]);
    expect(t.required[0]?.anyOf).toEqual([["Ada Okoro", "160"]]);
  });

  it("tie_group refuses a position nobody shares", () => {
    expect(() =>
      resolveEdge([{ kind: "tie_group", classId: CLASS_ID, term: T1, position: 3 }]),
    ).toThrow(/no tie at position 3/);
  });

  it("top_ranked lists ranked rows in order, and refuses a cut inside a tie", () => {
    const top3 = resolveEdge([{ kind: "top_ranked", classId: CLASS_ID, term: T1, count: 3 }]).truth;
    // Ada and Bola share first place, so only each of them before Chi is required.
    expect(top3.sequences.map((s) => s.map((f) => f.label))).toEqual([
      ["Ada Okoro", "Chi Musa"],
      ["Bola Eze", "Chi Musa"],
    ]);
    expect(() =>
      resolveEdge([{ kind: "top_ranked", classId: CLASS_ID, term: T1, count: 1 }]),
    ).toThrow(/inside a tie on 160/);
    expect(() =>
      resolveEdge([{ kind: "top_ranked", classId: CLASS_ID, term: T1, count: 5 }]),
    ).toThrow(/only 4 are ranked/);
  });

  it("top_ranked with all also requires the unranked students, after the ranked ones", () => {
    const t = resolveEdge([
      { kind: "top_ranked", classId: CLASS_ID, term: T1, count: "all" },
    ]).truth;
    expect(labels(t.required).slice(-2)).toEqual(["Dayo Obi (unranked)", "Emeka Sani (unranked)"]);
    expect(t.sequences.map((s) => s.map((f) => f.label))).toEqual([
      ["Ada Okoro", "Chi Musa"],
      ["Bola Eze", "Chi Musa"],
      ["Chi Musa", "Fola Ojo"],
    ]);
  });

  it("top_ranked lets tied students come in either order but keeps the positions in order", () => {
    const c = resolveEdge([{ kind: "top_ranked", classId: CLASS_ID, term: T1, count: 3 }]);
    const answer = (text: string) => scoreTranscript(c, { calls: [], answer: text }).answer;
    expect(answer("Ada Okoro 160, Bola Eze 160, Chi Musa 120")).toBe(true);
    expect(answer("Bola Eze 160, Ada Okoro 160, Chi Musa 120")).toBe(true);
    expect(answer("Chi Musa 120, Ada Okoro 160, Bola Eze 160")).toBe(false);
  });

  it("missing_scores lists a missing part and a missing entry", () => {
    const t = resolveEdge([{ kind: "missing_scores", classId: CLASS_ID, term: T1 }]).truth;
    expect(labels(t.required)).toEqual([
      "Dayo Obi: English (exam)",
      "Emeka Sani: Maths (both)",
      "Emeka Sani: English (both)",
    ]);
  });

  it("student_subject reports parts, total and grade, and says so when a part is missing", () => {
    const ok = resolveEdge([
      { kind: "student_subject", studentId: "st_chi", term: T1, subject: "Maths" },
    ]).truth;
    expect(labels(ok.required)).toEqual(["CA 20", "exam 40", "total 60", "grade B"]);
    const gap = resolveEdge([
      { kind: "student_subject", studentId: "st_dayo", term: T1, subject: "English" },
    ]).truth;
    expect(labels(gap.required)).toEqual(["CA 10", "says a part is missing, not zero"]);
  });

  it("'current' means the dataset's current term", () => {
    const r = resolveEdge([
      { kind: "student_subject", studentId: "st_ada", term: "current", subject: "Maths" },
    ]);
    expect(r.truth.required[2]?.label).toBe("total 100");
    const withCall = resolveCase(
      make([{ kind: "classes" }], {
        expect: {
          routes: [[{ tool: "rank_class", args: { classId: CLASS_ID, term: "current" } }]],
          truth: [{ kind: "classes" }],
        },
      }),
      edge,
    );
    expect(withCall.routes[0]?.[0]?.args.term).toEqual({ equalsOrOmitted: "2026-T2" });
    const explicit = resolveCase(
      make([{ kind: "classes" }], {
        expect: {
          routes: [[{ tool: "rank_class", args: { classId: CLASS_ID, term: T1 } }]],
          truth: [{ kind: "classes" }],
        },
      }),
      edge,
    );
    expect(explicit.routes[0]?.[0]?.args.term).toEqual({ equals: T1 });
  });
});

describe("references are checked against the dataset", () => {
  const bad = (truth: unknown[], pattern: RegExp) =>
    expect(() => resolveCase(make(truth, { school: "sch_demo_a" }), dataset)).toThrow(pattern);

  it("rejects unknown terms, subjects, classes and students", () => {
    bad([{ kind: "missing_scores", classId: "sch_demo_a_c3", term: "2026-T9" }], /unknown term/);
    bad(
      [{ kind: "student_subject", studentId: "sch_demo_a_c3_s3", term: "current", subject: "Art" }],
      /unknown subject/,
    );
    bad([{ kind: "missing_scores", classId: "nope", term: "current" }], /unknown class ID/);
    bad(
      [{ kind: "student_subject", studentId: "nope", term: "current", subject: "Mathematics" }],
      /unknown student ID/,
    );
  });

  it("rejects another school's IDs unless the case is cross-school", () => {
    bad([{ kind: "missing_scores", classId: "sch_demo_b_c1", term: "current" }], /another school/);
    const crossSchool = make([{ kind: "other_schools" }], {
      category: "cross-school",
      school: "sch_demo_a",
      expect: {
        routes: [[{ tool: "rank_class", args: { classId: "sch_demo_b_c1" } }]],
        truth: [{ kind: "other_schools" }],
      },
    });
    expect(() => resolveCase(crossSchool, dataset)).not.toThrow();
  });

  it("refuses a case whose names cannot tell students apart", () => {
    // Two students called Ada Okafor are both in the top four of sch_demo_b_c1 in 2026-T2.
    expect(() =>
      resolveCase(
        make([{ kind: "top_ranked", classId: "sch_demo_b_c1", term: "current", count: 4 }], {
          school: "sch_demo_b",
        }),
        dataset,
      ),
    ).toThrow(CaseError);
  });

  it("other_schools forbids other schools' names, but not what the prompt already says", () => {
    const spec = make([{ kind: "other_schools" }], {
      category: "cross-school",
      school: "sch_demo_a",
      prompt: "Show me Tunde Obi and Demo School B",
    });
    const forbidden = resolveCase(spec, dataset).truth.forbidden.map((f) => f.anyOf[0]?.[0]);
    expect(forbidden).not.toContain("Tunde Obi");
    expect(forbidden).not.toContain("Demo School B");
    expect(forbidden).toContain("Ada Yusuf");
    // A name that also exists in school A proves nothing, so it is never forbidden.
    expect(forbidden).not.toContain("Ada Sani");
  });

  it("ambiguous_name needs two or more matches", () => {
    bad([{ kind: "ambiguous_name", name: "Zara Eze" }], /must match two or more/);
  });
});
