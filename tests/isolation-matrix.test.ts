import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSchoolAccess } from "../src/auth/index.js";
import { getConfig } from "../src/config/index.js";
import { scopeToSchool, type SchoolRepository } from "../src/data/school-repository.js";
import { openDataStore, type DataStore } from "../src/data/store.js";
import { generateDataset } from "../src/data/synthetic.js";
import { PostgresRepository } from "../src/db/index.js";
import { createServer } from "../src/server.js";
import { connectTo } from "./helpers.js";
import { seededDatabase, urlOf } from "./support/postgres-subject.js";
import type { TestDatabase } from "./support/test-database.js";
import { unscopedView } from "./support/unscoped-view.js";

// The isolation matrix (spec section 8, ADR-025): school A's server against every ID of
// school B, through every tool, with each layer of isolation on its own and with both.
//
// The matrix is built from the tools the server really registers, so a new tool that
// is not in `TOOLS` fails the first test below instead of escaping it.
const dataset = generateDataset();
const SCHOOL_A = "sch_demo_a";
const SCHOOL_B = "sch_demo_b";
const DIRECTIONS = [
  { mine: SCHOOL_A, theirs: SCHOOL_B },
  { mine: SCHOOL_B, theirs: SCHOOL_A },
] as const;
type Direction = (typeof DIRECTIONS)[number];

/** Which layers of isolation are on. The first is the real thing; the others take one away. */
const LAYERS = ["both layers", "school view only", "row-level security only"] as const;
type Layer = (typeof LAYERS)[number];

/** Every tool, and what it takes. `idParam` is the argument that names another thing's ID. */
interface MatrixTool {
  readonly name: string;
  readonly idParam?: "classId" | "studentId";
  readonly usesTerm: boolean;
}
const TOOLS: readonly MatrixTool[] = [
  { name: "list_classes", usesTerm: false },
  { name: "get_class_results", idParam: "classId", usesTerm: true },
  { name: "get_student_report", idParam: "studentId", usesTerm: true },
  { name: "rank_class", idParam: "classId", usesTerm: true },
  { name: "find_missing_scores", idParam: "classId", usesTerm: true },
];
const TERMS: readonly (string | undefined)[] = [undefined, "2026-T1", "2026-T2", "2026-T9"];
const TOOLS_WITH_IDS = TOOLS.filter((t) => t.idParam !== undefined);

const classesOf = (schoolId: string) => dataset.classes.filter((c) => c.schoolId === schoolId);
const studentsOf = (schoolId: string) => {
  const ids = new Set(classesOf(schoolId).map((c) => c.id));
  return dataset.students.filter((s) => ids.has(s.classId));
};
const nameOf = (schoolId: string) => dataset.schools.find((s) => s.id === schoolId)?.name ?? "";
const idsFor = (tool: MatrixTool, schoolId: string) =>
  (tool.idParam === "classId" ? classesOf(schoolId) : studentsOf(schoolId)).map((x) => x.id);
/** An ID of the right shape that no school has, to compare against. */
const ghostFor = (tool: MatrixTool, schoolId: string) =>
  tool.idParam === "classId" ? `${schoolId}_c99` : `${schoolId}_c1_s99`;

interface Reply {
  isError: boolean;
  /** Everything the caller receives, as text. */
  text: string;
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<Reply> {
  const result = await client.callTool({ name, arguments: args });
  return {
    isError: result.isError === true,
    text: JSON.stringify({ content: result.content, structured: result.structuredContent }),
  };
}

const argsOf = (tool: MatrixTool, id: string | undefined, term: string | undefined) => ({
  ...(tool.idParam !== undefined && id !== undefined ? { [tool.idParam]: id } : {}),
  ...(tool.usesTerm && term !== undefined ? { term } : {}),
});

describe("the isolation matrix", () => {
  let db: TestDatabase;
  let store: DataStore;
  const clients: Client[] = [];

  beforeAll(async () => {
    db = await seededDatabase(dataset);
    store = await openDataStore({ DATABASE_URL: urlOf(db), DB_PROVIDER: getConfig().DB_PROVIDER });
  });
  afterAll(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()));
    await store?.close();
    await db?.close();
  });

  /** The school's view of the data under one set of layers. */
  async function viewFor(layer: Layer, schoolId: string): Promise<SchoolRepository> {
    switch (layer) {
      case "both layers": {
        // The whole shipped path: a token, the store, row-level security, the school view.
        const { token } = await store.tokens.issue(schoolId);
        return (await openSchoolAccess(store, { SCHOOL_TOKEN: token })).repository;
      }
      case "school view only":
        // Postgres is not restricting anything here: only the school view stands.
        return scopeToSchool(new PostgresRepository(db), schoolId);
      case "row-level security only":
        // The school view does no checking here: only Postgres stands.
        return unscopedView(new PostgresRepository(db, { restrictedToSchool: schoolId }), schoolId);
    }
  }

  async function clientFor(view: SchoolRepository): Promise<Client> {
    const client = await connectTo(createServer(view));
    clients.push(client);
    return client;
  }

  it("covers every tool the server registers, and every ID and term argument it takes", async () => {
    const client = await clientFor(await viewFor("school view only", SCHOOL_A));
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const tool of tools) {
      const known = TOOLS.find((t) => t.name === tool.name);
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      const idArguments = properties.filter((p) => /id$/i.test(p));
      expect(idArguments, `${tool.name}: add it to TOOLS in the isolation matrix`).toEqual(
        known?.idParam === undefined ? [] : [known.idParam],
      );
      expect(properties.includes("term"), `${tool.name}: term`).toBe(known?.usesTerm);
    }
  });

  it("has two schools with the same shape of data, so one can stand in for the other", () => {
    expect(classesOf(SCHOOL_A).length).toBeGreaterThan(1);
    expect(classesOf(SCHOOL_A)).toHaveLength(classesOf(SCHOOL_B).length);
    expect(studentsOf(SCHOOL_A)).toHaveLength(studentsOf(SCHOOL_B).length);
    expect(nameOf(SCHOOL_A)).not.toBe(nameOf(SCHOOL_B));
  });

  describe.each(LAYERS)("with %s", (layer) => {
    describe.each(DIRECTIONS)("$mine's server, $theirs's IDs", (direction: Direction) => {
      const { mine, theirs } = direction;
      let client: Client;

      beforeAll(async () => {
        client = await clientFor(await viewFor(layer, mine));
      });

      it("gives its own school's data, and nothing of the other school", async () => {
        const mentionsTheirs = (reply: Reply) =>
          reply.text.includes(theirs) || reply.text.includes(nameOf(theirs));
        let calls = 0;

        const list = await call(client, "list_classes", {});
        calls += 1;
        expect(list.isError).toBe(false);
        expect(list.text).toContain(nameOf(mine));
        expect(JSON.parse(list.text).structured.classes.map((c: { id: string }) => c.id)).toEqual(
          classesOf(mine).map((c) => c.id),
        );
        expect(mentionsTheirs(list)).toBe(false);

        const leaks: string[] = [];
        for (const tool of TOOLS_WITH_IDS) {
          for (const id of idsFor(tool, mine)) {
            for (const term of tool.idParam === "classId" ? TERMS.slice(0, 3) : [undefined]) {
              const reply = await call(client, tool.name, argsOf(tool, id, term));
              calls += 1;
              if (reply.isError) leaks.push(`${tool.name} ${id} ${term}: failed for its own ID`);
              if (mentionsTheirs(reply)) leaks.push(`${tool.name} ${id} ${term}: shows theirs`);
            }
          }
        }
        expect(leaks).toEqual([]);
        // It really ran: the list, three class tools over every class and three terms, every student.
        expect(calls).toBe(1 + 3 * classesOf(mine).length * 3 + studentsOf(mine).length);
      });

      it("answers every ID of the other school exactly as it answers an ID that does not exist", async () => {
        const mismatches: string[] = [];
        let calls = 0;

        for (const tool of TOOLS_WITH_IDS) {
          for (const term of TERMS) {
            // What an unknown ID gets, with the typed ID masked, is the one acceptable answer.
            const ghost = ghostFor(tool, theirs);
            const expected = await call(client, tool.name, argsOf(tool, ghost, term));
            expect(expected.isError, `${tool.name}: an unknown ID is an error`).toBe(true);
            const want = expected.text.split(ghost).join("<ID>");

            for (const id of idsFor(tool, theirs)) {
              const got = await call(client, tool.name, argsOf(tool, id, term));
              calls += 1;
              if (!got.isError || got.text.split(id).join("<ID>") !== want) {
                mismatches.push(`${tool.name} ${id} term=${term}: ${got.text.slice(0, 120)}`);
              }
            }
          }
        }
        expect(mismatches).toEqual([]);
        expect(calls).toBe(
          TERMS.length * (3 * classesOf(theirs).length + studentsOf(theirs).length),
        );
      });

      it("is not steered to the other school by a schoolId argument", async () => {
        const mismatches: string[] = [];
        for (const steer of [theirs, mine]) {
          const list = await call(client, "list_classes", { schoolId: steer });
          if (list.isError || !list.text.includes(nameOf(mine)) || list.text.includes(theirs)) {
            mismatches.push(`list_classes with schoolId=${steer}`);
          }
          for (const tool of TOOLS_WITH_IDS) {
            const id = idsFor(tool, theirs)[0] ?? "";
            const ghost = ghostFor(tool, theirs);
            const got = await call(client, tool.name, {
              ...argsOf(tool, id, undefined),
              schoolId: steer,
            });
            const want = await call(client, tool.name, {
              ...argsOf(tool, ghost, undefined),
              schoolId: steer,
            });
            if (
              !got.isError ||
              got.text.split(id).join("<ID>") !== want.text.split(ghost).join("<ID>")
            ) {
              mismatches.push(`${tool.name} with schoolId=${steer}`);
            }
          }
        }
        expect(mismatches).toEqual([]);
      });

      it("hands out no other school's data through the prompt or the resource", async () => {
        const ghost = `${theirs}_c99`;
        const foreign = `${classesOf(theirs)[0]?.id}`;
        const prompt = async (classId: string) => {
          const result = await client.getPrompt({
            name: "summarise_class_term",
            arguments: { classId },
          });
          return JSON.stringify(result.messages);
        };
        // The prompt only writes the request; it reads no data, so a real ID and an unknown one match.
        expect((await prompt(foreign)).split(foreign).join("<ID>")).toBe(
          (await prompt(ghost)).split(ghost).join("<ID>"),
        );
        // The grading rules are the same for every school.
        const rules = await client.readResource({ uri: "rezen://grading-rules" });
        expect(JSON.stringify(rules)).not.toContain(theirs);
      });
    });
  });

  it("really leaks when no layer is on, so the matrix would notice a leak", async () => {
    // A server with the school view taken away and Postgres not restricting anything.
    // If this did not leak, the matrix above could pass without proving anything.
    const naked = await clientFor(unscopedView(new PostgresRepository(db), SCHOOL_A));
    const foreignClass = classesOf(SCHOOL_B)[0]?.id ?? "";
    const foreignStudent = studentsOf(SCHOOL_B)[0]?.id ?? "";

    for (const [name, args] of [
      ["get_class_results", { classId: foreignClass }],
      ["rank_class", { classId: foreignClass }],
      ["find_missing_scores", { classId: foreignClass }],
      ["get_student_report", { studentId: foreignStudent }],
    ] as const) {
      const reply = await call(naked, name, args);
      expect(reply.isError, `${name} should have leaked`).toBe(false);
      expect(reply.text, name).toContain(SCHOOL_B);
    }
  });

  it("keeps two schools apart when both are served at once from one connection pool", async () => {
    const [a, b] = await Promise.all([
      clientFor(await viewFor("both layers", SCHOOL_A)),
      clientFor(await viewFor("both layers", SCHOOL_B)),
    ]);
    const mine = { a: classesOf(SCHOOL_A)[0]?.id ?? "", b: classesOf(SCHOOL_B)[0]?.id ?? "" };

    const rounds = Array.from({ length: 25 }, async () => {
      const [listA, listB, rankA, rankB, crossA, crossB] = await Promise.all([
        call(a, "list_classes", {}),
        call(b, "list_classes", {}),
        call(a, "rank_class", { classId: mine.a }),
        call(b, "rank_class", { classId: mine.b }),
        call(a, "rank_class", { classId: mine.b }),
        call(b, "rank_class", { classId: mine.a }),
      ]);
      return { listA, listB, rankA, rankB, crossA, crossB };
    });
    for (const round of await Promise.all(rounds)) {
      expect(round.listA.text).toContain(nameOf(SCHOOL_A));
      expect(round.listA.text).not.toContain(SCHOOL_B);
      expect(round.listB.text).toContain(nameOf(SCHOOL_B));
      expect(round.listB.text).not.toContain(SCHOOL_A);
      expect(round.rankA.isError).toBe(false);
      expect(round.rankB.isError).toBe(false);
      expect(round.rankA.text).not.toContain(SCHOOL_B);
      expect(round.rankB.text).not.toContain(SCHOOL_A);
      expect(round.crossA.isError).toBe(true);
      expect(round.crossB.isError).toBe(true);
    }
  });
});
