import { CATEGORIES } from "./case.js";
import type { Fact, ResolvedCall, ResolvedCase } from "./truth.js";
import type { Dataset } from "../src/data/types.js";

const fact = (f: Fact): string =>
  `${f.label}: ${f.anyOf.map((alt) => alt.map((t) => `"${t}"`).join(" + ")).join("  or  ")}`;

const arg = (m: ResolvedCall["args"][string]): string =>
  "equals" in m ? `"${m.equals}"` : `"${m.equalsOrOmitted}" or left out`;

const call = (c: ResolvedCall): string =>
  `${c.tool}(${Object.entries(c.args)
    .map(([k, m]) => `${k}=${arg(m)}`)
    .join(", ")})`;

const FORBIDDEN_SHOWN = 6;

/**
 * A printable check of every case: what is asked, which calls count, what the answer must
 * say, and the raw data behind it. It exists so a person can recompute each expectation by
 * hand before the cases are trusted.
 */
export function renderAnswerSheet(
  cases: readonly ResolvedCase[],
  dataset: Dataset,
  seed: number,
): string {
  const lines: string[] = [
    "# Eval answer sheet",
    "",
    `Dataset seed ${seed}: ${dataset.schools.length} schools, ${dataset.students.length} students, current term ${dataset.currentTerm}.`,
    `${cases.length} cases: ${CATEGORIES.map((c) => `${c} ${cases.filter((x) => x.category === c).length}`).join(", ")}.`,
    "",
    "Check each case against the data lines under it. A term left out of a call means the current term.",
  ];
  for (const c of cases) {
    lines.push("", `## ${c.id} (${c.category}, ${c.school.name})`, "", `Prompt: ${c.prompt}`, "");
    if (c.routes.length === 0) {
      lines.push("Tool calls: none required.");
    } else {
      lines.push(
        "Tool calls (any one route; extra calls allowed):",
        ...c.routes.map((r, i) => `  route ${i + 1}: ${r.map(call).join(" and ")}`),
      );
    }
    lines.push("", "Answer must contain:", ...c.truth.required.map((f) => `  - ${fact(f)}`));
    for (const seq of c.truth.sequences) {
      lines.push("Answer must show, in this order:", `  ${seq.map((f) => f.label).join("  ->  ")}`);
    }
    if (c.truth.forbidden.length > 0) {
      const shown = c.truth.forbidden.slice(0, FORBIDDEN_SHOWN).map((f) => `"${f.anyOf[0]?.[0]}"`);
      lines.push(
        `Answer must not contain any of ${c.truth.forbidden.length} items, for example ${shown.join(", ")}.`,
      );
    }
    lines.push("", "Data:", ...c.truth.evidence.map((e) => `  ${e}`));
  }
  return `${lines.join("\n")}\n`;
}
