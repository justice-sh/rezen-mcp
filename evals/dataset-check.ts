import type { SchoolRepository } from "../src/data/school-repository.js";
import type { Dataset } from "../src/data/types.js";
import { EvalError } from "./errors.js";

const scoreLine = (s: {
  studentId: string;
  subject: string;
  ca: number | null;
  exam: number | null;
}) => `${s.studentId}|${s.subject}|${s.ca ?? "-"}|${s.exam ?? "-"}`;

/**
 * Proves the database holds the dataset the expected answers were computed from (seed 42):
 * the current term, and every class's students and scores in every term. A database seeded
 * from anything else would make every correct answer look wrong, so the run stops instead.
 */
export async function verifyDatabaseMatchesDataset(
  school: SchoolRepository,
  dataset: Dataset,
): Promise<void> {
  const fix = 'Reset it and run "pnpm pre-deploy" on an empty database.';
  const stale = (what: string) =>
    new EvalError(`The database does not hold the eval dataset (${what}). ${fix}`);

  const current = await school.getCurrentTerm();
  if (current !== dataset.currentTerm) {
    throw stale(`its current term is ${current}, the dataset's is ${dataset.currentTerm}`);
  }
  const classes = dataset.classes.filter((c) => c.schoolId === school.schoolId);
  const stored = await school.listClasses();
  if (
    stored
      .map((c) => c.id)
      .sort()
      .join() !==
    classes
      .map((c) => c.id)
      .sort()
      .join()
  ) {
    throw stale(`the classes of ${school.schoolId} differ`);
  }
  for (const c of classes) {
    const students = dataset.students.filter((s) => s.classId === c.id);
    const storedStudents = await school.listStudents(c.id);
    const names = (list: { id: string; name: string }[]) =>
      list
        .map((s) => `${s.id}|${s.name}`)
        .sort()
        .join("\n");
    if (names(storedStudents) !== names(students)) throw stale(`the students of ${c.id} differ`);

    const ids = new Set(students.map((s) => s.id));
    for (const term of dataset.terms) {
      const expected = dataset.scores
        .filter((s) => s.term === term && ids.has(s.studentId))
        .map(scoreLine)
        .sort();
      const actual = (await school.listScores(c.id, term)).map(scoreLine).sort();
      if (expected.join("\n") !== actual.join("\n")) {
        throw stale(`the scores of ${c.id} in ${term} differ`);
      }
    }
  }
}
