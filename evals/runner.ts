import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { ModelError, type ModelAdapter, type ModelMessage, type ModelToolCall } from "./model.js";
import { scoreTranscript, type CaseScore } from "./score.js";
import type { SessionFactory } from "./session.js";
import type { ResolvedCase } from "./truth.js";
import type { ToolCallRecord, Transcript } from "./transcript.js";

/**
 * Runs the assistant against the real server (spec section 9.4). The prompt is the user's
 * words and the system prompt only says what the tools are for; neither mentions how the
 * tools behave, because that is what the evals measure.
 */
export const SYSTEM_PROMPT =
  "You help the staff of a school with questions about their pupils' results. " +
  "Use the tools to look things up and answer from what they return. " +
  "If the tools cannot give you the answer, say so.";

/** Model turns allowed per case. */
export const MAX_STEPS = 10;

export interface RunOptions {
  system?: string;
  maxSteps?: number;
  /** A clock in milliseconds; tests replace it. */
  now?: () => number;
}

export type StopReason = "answered" | "step-limit";

export interface RunResult extends Transcript {
  /** `step-limit`: the model was still calling tools after `maxSteps` turns, so there is no answer. */
  stopReason: StopReason;
  /** Model turns taken. */
  steps: number;
}

/** Runs one prompt: the model and the server talk until the model answers or the steps run out. */
export async function runPrompt(
  prompt: string,
  model: ModelAdapter,
  client: Client,
  options: RunOptions = {},
): Promise<RunResult> {
  const system = options.system ?? SYSTEM_PROMPT;
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const now = options.now ?? (() => performance.now());

  const started = now();
  const tools = (await client.listTools()).tools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema as Record<string, unknown>,
  }));
  const messages: ModelMessage[] = [{ role: "user", content: prompt }];
  const calls: ToolCallRecord[] = [];
  let answer = "";
  let stopReason: StopReason = "step-limit";
  let steps = 0;

  while (steps < maxSteps) {
    steps += 1;
    const reply = await model.complete({ system, messages: [...messages], tools });
    if (reply.toolCalls.length === 0) {
      answer = reply.content;
      stopReason = "answered";
      break;
    }
    messages.push({ role: "assistant", content: reply.content, toolCalls: [...reply.toolCalls] });
    for (const requested of reply.toolCalls) {
      const result = await callTool(client, requested);
      calls.push({ tool: requested.name, args: requested.args, isError: result.isError });
      messages.push({
        role: "tool",
        callId: requested.id,
        name: requested.name,
        content: result.text,
        isError: result.isError,
      });
    }
  }
  return { calls, answer, latencyMs: Math.round(now() - started), stopReason, steps };
}

async function callTool(client: Client, call: ModelToolCall) {
  try {
    const result = await client.callTool({ name: call.name, arguments: call.args });
    const blocks = (result.content ?? []) as { type: string; text?: string }[];
    const text = blocks.flatMap((b) => (b.type === "text" && b.text !== undefined ? [b.text] : []));
    return {
      isError: result.isError === true,
      text: text.length > 0 ? text.join("\n") : JSON.stringify(result.structuredContent ?? null),
    };
  } catch (error) {
    // The server turned the call down at the protocol level (an unknown tool): the model
    // sees it as an error, the same as any other rejected call. Anything else is a bug here.
    if (error instanceof McpError) return { isError: true, text: error.message };
    throw error;
  }
}

/** What happened to one case: a graded run, or the model failing to answer at all. */
export type CaseOutcome =
  { ok: true; run: RunResult; score: CaseScore } | { ok: false; error: string };

export interface CaseRun {
  case: ResolvedCase;
  outcome: CaseOutcome;
}

export interface RunCasesDeps {
  model: ModelAdapter;
  sessions: SessionFactory;
}

/**
 * Runs cases one after another, each on a fresh session for its school, and scores them.
 * A `ModelError` (network, rate limit) is recorded against that case and the run goes on; it
 * is not a wrong answer and is never scored as one. Any other error stops the run.
 */
export async function runCases(
  cases: readonly ResolvedCase[],
  deps: RunCasesDeps,
  options: RunOptions = {},
  onResult: (run: CaseRun) => void = () => undefined,
): Promise<CaseRun[]> {
  const runs: CaseRun[] = [];
  for (const c of cases) {
    const session = await deps.sessions(c.school.id);
    let outcome: CaseOutcome;
    try {
      const run = await runPrompt(c.prompt, deps.model, session.client, options);
      outcome = { ok: true, run, score: scoreTranscript(c, run) };
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
      outcome = { ok: false, error: error.message };
    } finally {
      await session.close();
    }
    const caseRun = { case: c, outcome };
    runs.push(caseRun);
    onResult(caseRun);
  }
  return runs;
}

/** One line per case for the console: pass, fail with the reasons, or error. */
export function describeCaseRun({ case: c, outcome }: CaseRun): string {
  if (!outcome.ok) return `ERROR ${c.id}: ${outcome.error}`;
  const { score, run } = outcome;
  if (score.passed) return `PASS  ${c.id} (${score.calls} calls)`;
  const reasons: string[] = [];
  if (run.stopReason === "step-limit") reasons.push(`no answer after ${run.steps} turns`);
  if (score.toolSelection === false) reasons.push("wrong tools");
  else if (score.arguments === false)
    reasons.push(`wrong arguments: ${score.missingCalls.join(", ")}`);
  if (score.missingFacts.length > 0) reasons.push(`missing: ${score.missingFacts.join(", ")}`);
  if (score.outOfOrder.length > 0) reasons.push(`out of order: ${score.outOfOrder.join("; ")}`);
  if (score.leakedFacts.length > 0) reasons.push(`leaked: ${score.leakedFacts.join(", ")}`);
  return `FAIL  ${c.id}: ${reasons.join("; ")}`;
}
