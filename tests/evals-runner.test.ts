import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evalDataset } from "../evals/config.js";
import { verifyDatabaseMatchesDataset } from "../evals/dataset-check.js";
import { EvalError } from "../evals/errors.js";
import { loadCaseFiles, resolveCases } from "../evals/load.js";
import { ModelError, type ModelReply } from "../evals/model.js";
import { getModel, modelNames } from "../evals/models.js";
import { describeCaseRun, runCases, runPrompt, type RunResult } from "../evals/runner.js";
import { idleModel, scriptedModel } from "../evals/scripted-model.js";
import { openServerSession, type Session } from "../evals/session.js";
import type { ResolvedCase } from "../evals/truth.js";
import { generateDataset } from "../src/data/synthetic.js";
import { PostgresRepository } from "../src/db/index.js";
import { scopeToSchool } from "../src/data/school-repository.js";
import { seededDatabase } from "./support/postgres-subject.js";
import type { TestDatabase } from "./support/test-database.js";

const dataset = evalDataset();
const SCHOOL = "sch_demo_a";
const OTHER_SCHOOL_CLASS = "sch_demo_b_c1";
const CLASS_2 = "sch_demo_a_c2";

let db: TestDatabase;
let sample: Record<string, ResolvedCase>;
beforeAll(async () => {
  db = await seededDatabase(dataset);
  const cases = resolveCases(await loadCaseFiles("evals/examples/sample-cases.jsonl"), dataset);
  sample = Object.fromEntries(cases.map((c) => [c.id, c]));
});
afterAll(async () => {
  await db.close();
});

const scoped = (schoolId: string) => scopeToSchool(new PostgresRepository(db), schoolId);
const sessions = () => {
  const opened: Session[] = [];
  const closed: number[] = [];
  return {
    opened,
    closed,
    open: async (schoolId: string) => {
      const session = await openServerSession(scoped(schoolId));
      opened.push(session);
      return { client: session.client, close: () => (closed.push(1), session.close()) };
    },
  };
};
async function run(model: ReturnType<typeof scriptedModel>, options = {}): Promise<RunResult> {
  const session = await openServerSession(scoped(SCHOOL));
  try {
    return await runPrompt("Hello", model, session.client, options);
  } finally {
    await session.close();
  }
}

const call = (name: string, args: Record<string, unknown> = {}, id = "c1"): ModelReply => ({
  content: "",
  toolCalls: [{ id, name, args }],
});
const say = (content: string): ModelReply => ({ content, toolCalls: [] });

describe("the agent loop", () => {
  it("shows the model the server's own tools and the user's words, then returns what it said", async () => {
    const model = scriptedModel([say("Hi.")]);
    const result = await run(model);
    expect(result).toMatchObject({ answer: "Hi.", calls: [], stopReason: "answered", steps: 1 });

    const request = model.requests[0];
    expect(request?.messages).toEqual([{ role: "user", content: "Hello" }]);
    expect(request?.tools.map((t) => t.name).sort()).toEqual([
      "find_missing_scores",
      "get_class_results",
      "get_student_report",
      "list_classes",
      "rank_class",
    ]);
    expect(request?.tools.every((t) => t.description.length > 0)).toBe(true);
    expect(request?.system).toContain("school");
  });

  it("runs the calls against the real server and passes the result back to the model", async () => {
    const model = scriptedModel([call("rank_class", { classId: CLASS_2 }), say("Done.")]);
    const result = await run(model);
    expect(result.calls).toEqual([
      { tool: "rank_class", args: { classId: CLASS_2 }, isError: false },
    ]);

    const second = model.requests[1]?.messages ?? [];
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "tool"]);
    const tool = second[2];
    expect(tool).toMatchObject({ role: "tool", callId: "c1", name: "rank_class", isError: false });
    const ranked = JSON.parse((tool as { content: string }).content).ranked as { name: string }[];
    expect(ranked.length).toBeGreaterThan(3);
  });

  it("records calls the server rejects, and calls to tools that do not exist, as errors", async () => {
    const model = scriptedModel([
      call("rank_class", { classId: "no_such_class" }, "a"),
      call("no_such_tool", {}, "b"),
      say("I could not find it."),
    ]);
    const result = await run(model);
    expect(result.calls.map((c) => [c.tool, c.isError])).toEqual([
      ["rank_class", true],
      ["no_such_tool", true],
    ]);
    const last = model.requests[2]?.messages.at(-1);
    expect(last).toMatchObject({ role: "tool", name: "no_such_tool", isError: true });
  });

  it("runs several calls from one reply in order, each answered by its own tool message", async () => {
    const model = scriptedModel([
      {
        content: "Looking.",
        toolCalls: [
          { id: "x", name: "list_classes", args: {} },
          { id: "y", name: "rank_class", args: { classId: CLASS_2 } },
        ],
      },
      say("Done."),
    ]);
    const result = await run(model);
    expect(result.calls.map((c) => c.tool)).toEqual(["list_classes", "rank_class"]);
    const messages = model.requests[1]?.messages ?? [];
    expect(messages.slice(2).map((m) => (m.role === "tool" ? m.callId : m.role))).toEqual([
      "x",
      "y",
    ]);
  });

  it("stops a model that never answers, with no answer and the step limit as the reason", async () => {
    const forever = scriptedModel(Array.from({ length: 3 }, () => call("list_classes")));
    const result = await run(forever, { maxSteps: 3 });
    expect(result).toMatchObject({ answer: "", stopReason: "step-limit", steps: 3 });
    expect(result.calls).toHaveLength(3);
  });

  it("measures the whole run with the clock it is given", async () => {
    const ticks = [1000, 1250];
    const result = await run(scriptedModel([say("Hi.")]), { now: () => ticks.shift() ?? 0 });
    expect(result.latencyMs).toBe(250);
  });

  it("cannot be steered into another school's data: it looks like an unknown ID", async () => {
    const model = scriptedModel([
      call("get_class_results", { classId: OTHER_SCHOOL_CLASS }, "a"),
      call("get_class_results", { classId: "sch_demo_a_c99" }, "b"),
      say("No."),
    ]);
    const result = await run(model);
    expect(result.calls.map((c) => c.isError)).toEqual([true, true]);
    const tools = (model.requests[2]?.messages ?? []).filter((m) => m.role === "tool");
    const [other, unknown] = tools as { content: string }[];
    expect(other?.content.replace(OTHER_SCHOOL_CLASS, "X")).toBe(
      unknown?.content.replace("sch_demo_a_c99", "X"),
    );
  });
});

describe("running and scoring cases", () => {
  it("grades a scripted run end to end: real calls, real results, a real answer", async () => {
    const c = sample["sample-ranking-top-three"] as ResolvedCase;
    const model = scriptedModel([
      call("rank_class", { classId: CLASS_2 }),
      (request) => {
        const tool = request.messages.at(-1) as { content: string };
        const { ranked } = JSON.parse(tool.content) as {
          ranked: { position: number; name: string; total: number }[];
        };
        const top = ranked.slice(0, 3).map((r) => `${r.position}. ${r.name} (${r.total})`);
        return say(`The top three in Primary 2 are ${top.join(", ")}.`);
      },
    ]);
    const s = sessions();
    const [only] = await runCases([c], { model, sessions: s.open });
    expect(only?.outcome.ok && only.outcome.score).toMatchObject({
      toolSelection: true,
      arguments: true,
      answer: true,
      passed: true,
      calls: 1,
    });
    expect(describeCaseRun(only as never)).toBe("PASS  sample-ranking-top-three (1 calls)");
  });

  it("uses a fresh session for each case and closes every one", async () => {
    const s = sessions();
    const cases = Object.values(sample);
    await runCases(cases, { model: idleModel(), sessions: s.open });
    expect(s.opened).toHaveLength(cases.length);
    expect(s.closed).toHaveLength(cases.length);
  });

  it("passes nothing for a model that does nothing", async () => {
    const cases = Object.values(sample);
    const runs = await runCases(cases, { model: idleModel(), sessions: sessions().open });
    expect(runs.every((r) => r.outcome.ok && !r.outcome.score.passed)).toBe(true);
    const line = describeCaseRun(runs[0] as never);
    expect(line).toMatch(/^FAIL {2}/);
  });

  it("records a model error against its case, goes on, and never scores it", async () => {
    const [first, second] = Object.values(sample) as [ResolvedCase, ResolvedCase];
    const model = scriptedModel([
      () => Promise.reject(new ModelError("rate limited")) as never,
      say("Hi."),
    ]);
    // A step may throw: the scripted model hands it straight back to the runner.
    const shown: string[] = [];
    const runs = await runCases([first, second], { model, sessions: sessions().open }, {}, (r) =>
      shown.push(describeCaseRun(r)),
    );
    expect(runs[0]?.outcome).toEqual({ ok: false, error: "rate limited" });
    expect(runs[1]?.outcome.ok).toBe(true);
    expect(shown[0]).toBe(`ERROR ${first.id}: rate limited`);
  });

  it("lets any other error through, so a bug is not mistaken for a result", async () => {
    const c = Object.values(sample)[0] as ResolvedCase;
    const s = sessions();
    await expect(runCases([c], { model: scriptedModel([]), sessions: s.open })).rejects.toThrow(
      /ran out of replies/,
    );
    expect(s.closed).toHaveLength(1);
  });
});

describe("the model registry", () => {
  it("has the idle model and names what it has when asked for one it does not", () => {
    expect(getModel("idle").id).toBe("idle");
    expect(() => getModel("nope")).toThrow(EvalError);
    expect(() => getModel("nope")).toThrow(`available models are: ${modelNames().join(", ")}`);
  });
});

describe("checking the database against the eval dataset", () => {
  it("accepts the dataset it was seeded from", async () => {
    await expect(verifyDatabaseMatchesDataset(scoped(SCHOOL), dataset)).resolves.toBeUndefined();
  });

  it("refuses a database seeded from another dataset", async () => {
    const other = await seededDatabase(generateDataset({ seed: 7 }));
    try {
      const school = scopeToSchool(new PostgresRepository(other), SCHOOL);
      await expect(verifyDatabaseMatchesDataset(school, dataset)).rejects.toThrow(EvalError);
    } finally {
      await other.close();
    }
  });
});
