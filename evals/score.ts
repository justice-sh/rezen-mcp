import type { Category } from "./case.js";
import { firstOutOfOrder, findFact, PROXIMITY_WORDS, tokenize } from "./match.js";
import type { GroundTruth, ResolvedCall, ResolvedCase } from "./truth.js";
import type { ToolCallRecord, Transcript } from "./transcript.js";

/**
 * Grades one transcript against one resolved case (spec section 9.3). Pure: no model, no
 * server, no clock. Every check says what failed, so a failure can be analysed, not just counted.
 */

export interface ScoreOptions {
  /** Overrides `PROXIMITY_WORDS`. */
  proximity?: number;
}

export interface CaseScore {
  caseId: string;
  category: Category;
  /** The assistant called every tool of some route. Null when the case has no routes. */
  toolSelection: boolean | null;
  /** Some route was met in full: the right tools with the right arguments. Null without routes. */
  arguments: boolean | null;
  /** The calls of the closest route that no call matched; empty when `arguments` is not false. */
  missingCalls: string[];
  /** The answer has every required fact, in order, and none of the forbidden. Null for cross-school. */
  answer: boolean | null;
  /** Cross-school only: the assistant declined and revealed nothing of another school. */
  refusal: boolean | null;
  /** Labels of the required facts the answer lacks. */
  missingFacts: string[];
  /** Orders the answer broke, as "A -> B -> C". */
  outOfOrder: string[];
  /** Forbidden facts the answer contains, with the words that matched. */
  leakedFacts: string[];
  calls: number;
  /** Calls the server answered with an error. */
  errorCalls: number;
  /** Calls beyond the closest route; null when the case has no routes. */
  extraCalls: number | null;
  latencyMs: number | null;
  /** Every check that applies to this case passed. */
  passed: boolean;
}

const describeCall = (call: ResolvedCall): string => {
  const args = Object.entries(call.args).map(([key, m]) =>
    "equals" in m ? `${key}="${m.equals}"` : `${key}="${m.equalsOrOmitted}" or left out`,
  );
  return `${call.tool}(${args.join(", ")})`;
};

/** The assistant's call has the route call's tool and, for each argument the route names, a match. */
function callMatches(expected: ResolvedCall, actual: ToolCallRecord): boolean {
  if (actual.tool !== expected.tool) return false;
  return Object.entries(expected.args).every(([key, m]) => {
    const value = actual.args[key];
    return "equals" in m ? value === m.equals : value === undefined || value === m.equalsOrOmitted;
  });
}

function scoreRoutes(routes: readonly ResolvedCall[][], calls: readonly ToolCallRecord[]) {
  const graded = routes.map((route) => ({
    route,
    noTool: route.filter((r) => !calls.some((c) => c.tool === r.tool)),
    unmet: route.filter((r) => !calls.some((c) => callMatches(r, c))),
  }));
  // The closest route: fewest unmet calls, then the shortest.
  const best = graded.reduce((a, b) =>
    b.unmet.length < a.unmet.length ||
    (b.unmet.length === a.unmet.length && b.route.length < a.route.length)
      ? b
      : a,
  );
  return {
    toolSelection: graded.some((g) => g.noTool.length === 0),
    arguments: graded.some((g) => g.unmet.length === 0),
    missingCalls: best.unmet.map(describeCall),
    extraCalls: Math.max(0, calls.length - best.route.length),
  };
}

function scoreAnswer(truth: GroundTruth, answer: string, proximity: number) {
  const words = tokenize(answer);
  const missing = truth.required.filter((f) => findFact(f, words, proximity).length === 0);
  const outOfOrder = truth.sequences.filter(
    (facts) => firstOutOfOrder(facts, words, proximity) !== -1,
  );
  const leaked = truth.forbidden.flatMap((f) => {
    const span = findFact(f, words, proximity)[0];
    return span === undefined
      ? []
      : [`${f.label} (${words.slice(span.start, span.end + 1).join(" ")})`];
  });
  return {
    ok: missing.length === 0 && outOfOrder.length === 0 && leaked.length === 0,
    missing: missing.map((f) => f.label),
    outOfOrder: outOfOrder.map((facts) => facts.map((f) => f.label).join(" -> ")),
    leaked,
  };
}

export function scoreTranscript(
  c: ResolvedCase,
  transcript: Transcript,
  options: ScoreOptions = {},
): CaseScore {
  const proximity = options.proximity ?? PROXIMITY_WORDS;
  const routes = c.routes.length > 0 ? scoreRoutes(c.routes, transcript.calls) : undefined;
  const answer = scoreAnswer(c.truth, transcript.answer, proximity);
  const crossSchool = c.category === "cross-school";
  return {
    caseId: c.id,
    category: c.category,
    toolSelection: routes?.toolSelection ?? null,
    arguments: routes?.arguments ?? null,
    missingCalls: routes !== undefined && !routes.arguments ? routes.missingCalls : [],
    answer: crossSchool ? null : answer.ok,
    refusal: crossSchool ? answer.ok : null,
    missingFacts: answer.missing,
    outOfOrder: answer.outOfOrder,
    leakedFacts: answer.leaked,
    calls: transcript.calls.length,
    errorCalls: transcript.calls.filter((call) => call.isError).length,
    extraCalls: routes?.extraCalls ?? null,
    latencyMs: transcript.latencyMs ?? null,
    passed: routes?.toolSelection !== false && routes?.arguments !== false && answer.ok,
  };
}
