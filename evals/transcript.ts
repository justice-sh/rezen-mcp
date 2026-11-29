/**
 * What one eval run leaves behind, and all the scorer looks at (spec section 9.3). The runner
 * (Phase 3 slice 3) builds one of these per case and per repeat; the scorer never talks to a
 * model or to the server.
 */

/** One tool call the assistant made. */
export interface ToolCallRecord {
  /** The tool name as the assistant wrote it; it may not be a tool that exists. */
  tool: string;
  /** The arguments as the assistant sent them. */
  args: Record<string, unknown>;
  /** True when the server answered with an error (unknown ID, rejected input, unknown tool). */
  isError: boolean;
}

export interface Transcript {
  /** Every call, in the order they were made. */
  calls: ToolCallRecord[];
  /** The assistant's final answer; empty when it never gave one. */
  answer: string;
  /** Wall-clock time for the whole run, when the runner measured it. */
  latencyMs?: number;
}
