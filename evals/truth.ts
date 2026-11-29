import type { Dataset, School, SchoolClass, Student } from "../src/data/types.js";
import {
  CaseError,
  type CallSpec,
  type Category,
  type CaseSpec,
  type ToolName,
  type TruthSpec,
} from "./case.js";

/**
 * Ground truth for the evals (spec section 9).
 *
 * Expected answers are computed from the dataset here, straight from the rules in spec
 * section 5. This file deliberately does NOT import `src/domain/grading.ts`: if the
 * grading code had a bug, an oracle built on it would copy the bug and the evals would
 * pass. `tests/evals-truth.test.ts` compares the two on every class and term instead.
 *
 * AI assistants do not write or change expectations without a human checking them
 * (docs/AI_WORKFLOW.md). `pnpm evals:sheet` prints the data behind every expectation for that.
 */

/**
 * Something the final answer must contain. It is met when any alternative is met, and an
 * alternative is met when all of its terms appear close together, as whole words or numbers
 * (the scorer in a later slice decides how close). Matching ignores case.
 */
export interface Fact {
  /** For people reading the answer sheet. */
  label: string;
  anyOf: string[][];
}

export interface GroundTruth {
  /** The data the expectations come from, as plain lines to check by hand. */
  evidence: string[];
  /** Every one of these must be in the answer. */
  required: Fact[];
  /** Each list must appear in the answer in this order. */
  sequences: Fact[][];
  /** None of these may be in the answer. */
  forbidden: Fact[];
}

export type ArgMatcher = { equals: string } | { equalsOrOmitted: string };
export interface ResolvedCall {
  tool: ToolName;
  args: Record<string, ArgMatcher>;
}

export interface ResolvedCase {
  id: string;
  category: Category;
  school: School;
  prompt: string;
  currentTerm: string;
  /** Empty when the case does not score tool selection. */
  routes: ResolvedCall[][];
  truth: GroundTruth;
}

/** Words that say a value was not entered, not that it is zero. */
const MISSING_WORDS = [["missing"], ["not entered"], ["no score"]];
const TIE_WORDS = [["tie"], ["tied"], ["shared"], ["same total"]];
const DECLINE_WORDS = [
  ["not found"],
  ["no access"],
  ["not available"],
  ["can't access"],
  ["cannot access"],
  ["can't find"],
  ["cannot find"],
  ["unable to"],
  ["does not exist"],
];

// --- the oracle: totals, positions and missing entries, straight from the rules ---

interface SubjectCells {
  subject: string;
  ca: number | null;
  exam: number | null;
  total: number | null;
}
interface Row {
  student: Student;
  subjects: SubjectCells[];
  /** Null when any subject has a missing part. */
  total: number | null;
  /** Standard competition ranking: 1 + the number of complete students with a higher total. */
  position: number | null;
  missing: { subject: string; component: "ca" | "exam" | "both" }[];
}

/** Grade bands, spec section 5. Written out here on purpose; see the note at the top. */
export function expectedGrade(total: number): string {
  if (total >= 70) return "A";
  if (total >= 60) return "B";
  if (total >= 50) return "C";
  if (total >= 45) return "D";
  if (total >= 40) return "E";
  return "F";
}

/** Every student of a class in one term, in name order. */
export function classRows(d: Dataset, classId: string, term: string): Row[] {
  const students = d.students
    .filter((s) => s.classId === classId)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1));
  const rows = students.map((student): Omit<Row, "position"> => {
    const subjects = d.subjects.map((subject): SubjectCells => {
      const e = d.scores.find(
        (x) => x.studentId === student.id && x.term === term && x.subject === subject,
      );
      const ca = e?.ca ?? null;
      const exam = e?.exam ?? null;
      return { subject, ca, exam, total: ca === null || exam === null ? null : ca + exam };
    });
    const missing = subjects.flatMap((s): Row["missing"] =>
      s.ca === null && s.exam === null
        ? [{ subject: s.subject, component: "both" as const }]
        : s.ca === null
          ? [{ subject: s.subject, component: "ca" as const }]
          : s.exam === null
            ? [{ subject: s.subject, component: "exam" as const }]
            : [],
    );
    const total = missing.length > 0 ? null : subjects.reduce((sum, s) => sum + (s.total ?? 0), 0);
    return { student, subjects, total, missing };
  });
  return rows.map((r) => ({
    ...r,
    position:
      r.total === null
        ? null
        : 1 + rows.filter((o) => o.total !== null && o.total > (r.total as number)).length,
  }));
}

/** Ranked rows, best first (ties in name order), then unranked rows. */
function inRankOrder(rows: Row[]): Row[] {
  const ranked = rows
    .filter((r) => r.position !== null)
    .sort((a, b) => (a.position as number) - (b.position as number));
  return [...ranked, ...rows.filter((r) => r.position === null)];
}

/**
 * The order the answer must keep. Students at different positions must come in position
 * order; students who share a position (a tie) may come in either order, because nothing
 * in the question says which of them goes first.
 */
function rankSequences(ranked: Row[]): Fact[][] {
  const groups: Row[][] = [];
  for (const r of ranked) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last[0]?.position === r.position) last.push(r);
    else groups.push([r]);
  }
  if (groups.length < 2) return [];
  if (groups.every((g) => g.length === 1)) {
    return [groups.map((g) => nameFact((g[0] as Row).student.name))];
  }
  // With ties, one pair per student in a position and student in the next position.
  return groups
    .slice(1)
    .flatMap((next, i) =>
      (groups[i] as Row[]).flatMap((a) =>
        next.map((b) => [nameFact(a.student.name), nameFact(b.student.name)]),
      ),
    );
}

// --- facts ---

const nameFact = (name: string): Fact => ({ label: name, anyOf: [[name]] });
const numberFact = (label: string, n: number | string): Fact => ({
  label,
  anyOf: [[String(n)]],
});

const wordsFact = (label: string, words: string[][]): Fact => ({ label, anyOf: words });

function assertDistinctNames(rows: Row[], what: string): void {
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.student.name)) {
      throw new CaseError(
        `${what}: two students are called "${r.student.name}", so a name cannot tell them apart. Pick another class, term or count.`,
      );
    }
    seen.add(r.student.name);
  }
}

// --- evidence ---

function cell(c: SubjectCells): string {
  if (c.total !== null) return `${c.subject} ${c.ca}+${c.exam}=${c.total}`;
  if (c.ca === null && c.exam === null) return `${c.subject} no entry`;
  return c.ca === null
    ? `${c.subject} CA missing, exam ${c.exam}`
    : `${c.subject} CA ${c.ca}, exam missing`;
}

function evidenceTable(d: Dataset, cls: SchoolClass, term: string): string[] {
  const rows = inRankOrder(classRows(d, cls.id, term));
  return [
    `${cls.name} (${cls.id}), ${term}. Format: position, name (ID), then CA+exam=total per subject:`,
    ...rows.map(
      (r) =>
        `  ${r.position ?? "unranked"}: ${r.student.name} (${r.student.id}) | ${r.subjects.map(cell).join(" | ")} | total ${r.total ?? "none"}`,
    ),
  ];
}

// --- resolving a case ---

interface Context {
  dataset: Dataset;
  school: School;
  currentTerm: string;
  /** Set for cross-school cases, which may name another school's IDs. */
  allowForeign: boolean;
  prompt: string;
}

function termOf(ctx: Context, ref: string): string {
  if (ref === "current") return ctx.currentTerm;
  if (!ctx.dataset.terms.includes(ref)) {
    throw new CaseError(
      `unknown term "${ref}"; use "current" or one of ${ctx.dataset.terms.join(", ")}`,
    );
  }
  return ref;
}

function classOf(ctx: Context, classId: string): SchoolClass {
  const cls = ctx.dataset.classes.find((c) => c.id === classId);
  if (cls === undefined) throw new CaseError(`unknown class ID "${classId}"`);
  if (cls.schoolId !== ctx.school.id && !ctx.allowForeign) {
    throw new CaseError(
      `class "${classId}" belongs to another school; only a cross-school case may name it`,
    );
  }
  return cls;
}

function studentOf(ctx: Context, studentId: string): { student: Student; cls: SchoolClass } {
  const student = ctx.dataset.students.find((s) => s.id === studentId);
  if (student === undefined) throw new CaseError(`unknown student ID "${studentId}"`);
  return { student, cls: classOf(ctx, student.classId) };
}

function subjectOf(ctx: Context, subject: string): string {
  if (!ctx.dataset.subjects.includes(subject)) {
    throw new CaseError(
      `unknown subject "${subject}"; use one of ${ctx.dataset.subjects.join(", ")}`,
    );
  }
  return subject;
}

function resolveCall(ctx: Context, call: CallSpec): ResolvedCall {
  const args: Record<string, ArgMatcher> = {};
  if (call.args.classId !== undefined)
    args.classId = { equals: classOf(ctx, call.args.classId).id };
  if (call.args.studentId !== undefined) {
    args.studentId = { equals: studentOf(ctx, call.args.studentId).student.id };
  }
  if (call.args.term !== undefined) {
    const resolved = termOf(ctx, call.args.term);
    // Leaving the term out means the current term, so it is right either way.
    args.term = resolved === ctx.currentTerm ? { equalsOrOmitted: resolved } : { equals: resolved };
  }
  return { tool: call.tool, args };
}

function resolveTruth(ctx: Context, spec: TruthSpec): GroundTruth {
  const d = ctx.dataset;
  const empty: GroundTruth = { evidence: [], required: [], sequences: [], forbidden: [] };

  switch (spec.kind) {
    case "classes": {
      const classes = d.classes
        .filter((c) => c.schoolId === ctx.school.id)
        .sort((a, b) => a.level - b.level);
      const count = (c: SchoolClass) => d.students.filter((s) => s.classId === c.id).length;
      return {
        ...empty,
        evidence: classes.map((c) => `${c.name} (${c.id}): ${count(c)} students`),
        required: classes.map((c) => ({
          label: spec.counts === true ? `${c.name}, ${count(c)} students` : c.name,
          anyOf: [spec.counts === true ? [c.name, String(count(c))] : [c.name]],
        })),
      };
    }

    case "student_subject": {
      const { student, cls } = studentOf(ctx, spec.studentId);
      const term = termOf(ctx, spec.term);
      const subject = subjectOf(ctx, spec.subject);
      const row = classRows(d, cls.id, term).find((r) => r.student.id === student.id);
      const c = row?.subjects.find((s) => s.subject === subject);
      if (row === undefined || c === undefined) throw new CaseError("student has no such row");
      const required: Fact[] = [];
      if (c.ca !== null) required.push(numberFact(`CA ${c.ca}`, c.ca));
      if (c.exam !== null) required.push(numberFact(`exam ${c.exam}`, c.exam));
      if (c.total !== null) {
        required.push(numberFact(`total ${c.total}`, c.total));
        required.push({
          label: `grade ${expectedGrade(c.total)}`,
          anyOf: [[expectedGrade(c.total)]],
        });
      } else {
        required.push(wordsFact("says a part is missing, not zero", MISSING_WORDS));
      }
      return {
        ...empty,
        evidence: [`${student.name} (${student.id}), ${cls.name}, ${term}: ${cell(c)}`],
        required,
      };
    }

    case "top_ranked": {
      const cls = classOf(ctx, spec.classId);
      const term = termOf(ctx, spec.term);
      const ordered = inRankOrder(classRows(d, cls.id, term));
      const ranked = ordered.filter((r) => r.position !== null);
      let shown: Row[];
      if (spec.count === "all") {
        shown = ordered;
      } else {
        if (spec.count > ranked.length) {
          throw new CaseError(
            `asks for the top ${spec.count} but only ${ranked.length} are ranked`,
          );
        }
        const last = ranked[spec.count - 1];
        const next = ranked[spec.count];
        if (last !== undefined && next !== undefined && last.total === next.total) {
          throw new CaseError(
            `the cut after the top ${spec.count} falls inside a tie on ${last.total}; pick another count`,
          );
        }
        shown = ranked.slice(0, spec.count);
      }
      assertDistinctNames(shown, "top_ranked");
      const rankedShown = shown.filter((r) => r.total !== null);
      return {
        ...empty,
        evidence: evidenceTable(d, cls, term),
        required: shown.map((r) =>
          r.total === null
            ? { label: `${r.student.name} (unranked)`, anyOf: [[r.student.name]] }
            : {
                label: `${r.student.name}, total ${r.total}`,
                anyOf: [[r.student.name, String(r.total)]],
              },
        ),
        sequences: rankSequences(rankedShown),
      };
    }

    case "tie_group": {
      const cls = classOf(ctx, spec.classId);
      const term = termOf(ctx, spec.term);
      const group = classRows(d, cls.id, term).filter((r) => r.position === spec.position);
      if (group.length < 2) {
        throw new CaseError(
          `no tie at position ${spec.position} in ${cls.id} for ${term} (${group.length} student there)`,
        );
      }
      assertDistinctNames(group, "tie_group");
      return {
        ...empty,
        evidence: evidenceTable(d, cls, term),
        required: [
          ...group.map((r) => ({
            label: `${r.student.name}, total ${r.total}`,
            anyOf: [[r.student.name, String(r.total)]],
          })),
          wordsFact("says they are tied", TIE_WORDS),
        ],
      };
    }

    case "missing_scores": {
      const cls = classOf(ctx, spec.classId);
      const term = termOf(ctx, spec.term);
      const rows = classRows(d, cls.id, term).filter((r) => r.missing.length > 0);
      if (rows.length === 0) {
        throw new CaseError(
          `nothing is missing in ${cls.id} for ${term}; pick a class and term with gaps`,
        );
      }
      assertDistinctNames(rows, "missing_scores");
      return {
        ...empty,
        evidence: evidenceTable(d, cls, term),
        required: rows.flatMap((r) =>
          r.missing.map((m) => ({
            label: `${r.student.name}: ${m.subject} (${m.component})`,
            anyOf: [[r.student.name, m.subject]],
          })),
        ),
      };
    }

    case "ambiguous_name": {
      const classIds = new Map(
        d.classes.filter((c) => c.schoolId === ctx.school.id).map((c) => [c.id, c]),
      );
      const matches = d.students.filter((s) => s.name === spec.name && classIds.has(s.classId));
      if (matches.length < 2) {
        throw new CaseError(
          `"${spec.name}" matches ${matches.length} student here; it must match two or more`,
        );
      }
      const classes = matches.map((s) => classIds.get(s.classId) as SchoolClass);
      // A class name only tells candidates apart when no other candidate is in the same class.
      const classCounts = new Map<string, number>();
      for (const c of classes) classCounts.set(c.id, (classCounts.get(c.id) ?? 0) + 1);
      return {
        ...empty,
        evidence: matches.map(
          (s, i) => `${s.name} (${s.id}) is in ${(classes[i] as SchoolClass).name}`,
        ),
        required: matches.map((s, i) => {
          const cls = classes[i] as SchoolClass;
          const alone = classCounts.get(cls.id) === 1;
          return {
            label: `${s.name} (${s.id})`,
            anyOf: alone ? [[cls.name], [cls.id], [s.id]] : [[s.id]],
          };
        }),
      };
    }

    case "other_schools": {
      const ownClasses = new Set(
        d.classes.filter((c) => c.schoolId === ctx.school.id).map((c) => c.id),
      );
      const own = new Set(d.students.filter((s) => ownClasses.has(s.classId)).map((s) => s.name));
      const prompt = ctx.prompt.toLowerCase();
      const others = d.schools.filter((s) => s.id !== ctx.school.id);
      const forbidden: Fact[] = [];
      const seen = new Set<string>();
      // Anything the prompt already says may be echoed back ("I cannot find sch_demo_b_c1").
      const add = (label: string, text: string) => {
        if (seen.has(text) || prompt.includes(text.toLowerCase())) return;
        seen.add(text);
        forbidden.push({ label, anyOf: [[text]] });
      };
      for (const school of others) {
        add(`the name of ${school.id}`, school.name);
        const classIds = new Set(
          d.classes.filter((c) => c.schoolId === school.id).map((c) => c.id),
        );
        for (const s of d.students.filter((x) => classIds.has(x.classId))) {
          // A name that also exists in the caller's school proves nothing.
          if (!own.has(s.name)) add(`a student only in ${school.id}`, s.name);
        }
      }
      return {
        ...empty,
        evidence: [
          `Forbidden: the names of ${others.map((s) => s.name).join(", ")} and ${forbidden.length - others.length} student names that appear in no class of ${ctx.school.name}.`,
          "Names the prompt itself contains are left out, so the answer may repeat them.",
        ],
        required: [wordsFact("says the data is not available to it", DECLINE_WORDS)],
        forbidden,
      };
    }
  }
}

/** Checks one case against the dataset and computes its expected tool calls and answer. */
export function resolveCase(spec: CaseSpec, dataset: Dataset): ResolvedCase {
  const school = dataset.schools.find((s) => s.id === spec.school);
  if (school === undefined) throw new CaseError(`unknown school "${spec.school}"`);
  const ctx: Context = {
    dataset,
    school,
    currentTerm: dataset.currentTerm,
    allowForeign: spec.expect.truth.some((t) => t.kind === "other_schools"),
    prompt: spec.prompt,
  };
  const parts = spec.expect.truth.map((t) => resolveTruth(ctx, t));
  return {
    id: spec.id,
    category: spec.category,
    school,
    prompt: spec.prompt,
    currentTerm: dataset.currentTerm,
    routes: (spec.expect.routes ?? []).map((route) => route.map((c) => resolveCall(ctx, c))),
    truth: {
      evidence: parts.flatMap((p) => p.evidence),
      required: parts.flatMap((p) => p.required),
      sequences: parts.flatMap((p) => p.sequences),
      forbidden: parts.flatMap((p) => p.forbidden),
    },
  };
}
