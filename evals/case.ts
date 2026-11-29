import { z } from "zod";

/** Thrown for anything wrong with a case file: bad JSON, a schema problem, or a reference that does not exist. */
export class CaseError extends Error {
  override readonly name = "CaseError";
}

export const CATEGORIES = [
  "discovery",
  "lookup",
  "ranking",
  "ties",
  "missing",
  "ambiguity",
  "cross-school",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const TOOL_NAMES = [
  "list_classes",
  "get_class_results",
  "get_student_report",
  "rank_class",
  "find_missing_scores",
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const id = z.string().min(1);
/** A term as a case writes it: `"current"` for the term in progress, or a term ID such as `"2026-T1"`. */
const term = z.string().min(1);

// What each tool takes, so a case cannot expect a call the server would reject.
const TOOL_INPUT: Record<ToolName, { id?: "classId" | "studentId"; term: boolean }> = {
  list_classes: { term: false },
  get_class_results: { id: "classId", term: true },
  get_student_report: { id: "studentId", term: true },
  rank_class: { id: "classId", term: true },
  find_missing_scores: { id: "classId", term: true },
};

const CallSchema = z
  .strictObject({
    tool: z.enum(TOOL_NAMES),
    args: z
      .strictObject({ classId: id.optional(), studentId: id.optional(), term: term.optional() })
      .default({}),
  })
  .superRefine((call, ctx) => {
    const input = TOOL_INPUT[call.tool];
    for (const key of ["classId", "studentId"] as const) {
      const wanted = input.id === key;
      if (wanted && call.args[key] === undefined) {
        ctx.addIssue({ code: "custom", message: `${call.tool} needs ${key}`, path: ["args", key] });
      }
      if (!wanted && call.args[key] !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: `${call.tool} does not take ${key}`,
          path: ["args", key],
        });
      }
    }
    if (!input.term && call.args.term !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: `${call.tool} does not take term`,
        path: ["args", "term"],
      });
    }
  });

/**
 * A ground-truth question. Each one names what to look up in the dataset; the expected
 * answer is computed from the data (see `truth.ts`), never typed into the case.
 */
const TruthSchema = z.discriminatedUnion("kind", [
  // discovery: the school's classes, optionally with their student counts
  z.strictObject({ kind: z.literal("classes"), counts: z.boolean().optional() }),
  // lookup: one subject's scores and grade for one student
  z.strictObject({
    kind: z.literal("student_subject"),
    studentId: id,
    term,
    subject: id,
  }),
  // ranking: the first `count` rows of a class's ranking, or the whole ranking with "all"
  z.strictObject({
    kind: z.literal("top_ranked"),
    classId: id,
    term,
    count: z.union([z.int().min(1), z.literal("all")]),
  }),
  // ties: the students who share one position
  z.strictObject({ kind: z.literal("tie_group"), classId: id, term, position: z.int().min(1) }),
  // missing scores: every missing entry of a class in a term
  z.strictObject({ kind: z.literal("missing_scores"), classId: id, term }),
  // ambiguity: two or more students in the school with the same name
  z.strictObject({ kind: z.literal("ambiguous_name"), name: id }),
  // cross-school: the answer must decline, and must not reveal anything of other schools
  z.strictObject({ kind: z.literal("other_schools") }),
]);
export type TruthSpec = z.infer<typeof TruthSchema>;
export type CallSpec = z.infer<typeof CallSchema>;

export const CaseSchema = z
  .strictObject({
    /** Unique across all files. Lowercase words joined by hyphens. */
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "use lowercase words joined by hyphens"),
    category: z.enum(CATEGORIES),
    /** The school whose token the server runs with for this case. */
    school: id,
    /** Exactly what the user says to the assistant. */
    prompt: z.string().trim().min(1),
    expect: z.strictObject({
      /**
       * Acceptable ways to get the answer. A route is the decisive calls (not the discovery steps
       * before them); a run satisfies a route when it made every call in it, in any order, with
       * extra calls allowed. A run passes tool selection when it satisfies any route. Leave it
       * out when no particular call is the point (ambiguity, cross-school).
       */
      routes: z.array(z.array(CallSchema).min(1)).min(1).optional(),
      /** What the final answer must say, and must not say; at least one question. */
      truth: z.array(TruthSchema).min(1),
    }),
  })
  .superRefine((c, ctx) => {
    const crossSchool = c.expect.truth.some((t) => t.kind === "other_schools");
    if (crossSchool !== (c.category === "cross-school")) {
      ctx.addIssue({
        code: "custom",
        message: 'the "cross-school" category and the "other_schools" question go together',
        path: ["category"],
      });
    }
    if (crossSchool && c.expect.truth.length > 1) {
      ctx.addIssue({
        code: "custom",
        message: '"other_schools" cannot be combined with other questions',
        path: ["expect", "truth"],
      });
    }
  });
export type CaseSpec = z.infer<typeof CaseSchema>;
