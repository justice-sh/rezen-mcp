import type { ClassSummary, Repository } from "../../src/data/repository.js";
import type { SchoolRepository } from "../../src/data/school-repository.js";
import type { School, SchoolClass, ScoreEntry, Student } from "../../src/data/types.js";

/**
 * A `SchoolRepository` with **no isolation of its own**: it has the school's ID, and
 * forwards every read to `repo` as it is, with no check that a class or student belongs
 * to that school.
 *
 * It exists for the isolation matrix. Over a repository that Postgres restricts
 * (ADR-024), it is the second layer standing alone, with the first layer (ADR-021)
 * taken away. Over an unrestricted repository it is a server with no isolation at all,
 * which the matrix uses to prove that it can see a leak when there is one.
 *
 * Tests only. Nothing in `src` may use this.
 */
export function unscopedView(repo: Repository, schoolId: string): SchoolRepository {
  return {
    schoolId,
    getSchool: (): Promise<School | undefined> => repo.getSchool(schoolId),
    listClasses: (): Promise<ClassSummary[]> => repo.listClasses(schoolId),
    getClass: (classId: string): Promise<SchoolClass | undefined> => repo.getClass(classId),
    getStudent: (studentId: string): Promise<Student | undefined> => repo.getStudent(studentId),
    listStudents: (classId: string): Promise<Student[]> => repo.listStudents(classId),
    listScores: (classId: string, term: string): Promise<ScoreEntry[]> =>
      repo.listScores(classId, term),
    listSubjects: (): Promise<string[]> => repo.listSubjects(),
    listTerms: (): Promise<string[]> => repo.listTerms(),
    getCurrentTerm: (): Promise<string> => repo.getCurrentTerm(),
  };
}
