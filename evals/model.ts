/**
 * The only thing the runner knows about a model (ADR-026, ADR-030). An adapter turns this
 * shape into one provider's API and back, so a new model is a registry entry and a new API
 * format is one new adapter; the runner and the scorer never change.
 */

/** A tool as the model is shown it: the name, description and input schema the server advertises. */
export interface ModelTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** One tool call the model asked for. `id` pairs it with the tool message that answers it. */
export interface ModelToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ModelMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ModelToolCall[] }
  | { role: "tool"; callId: string; name: string; content: string; isError: boolean };

export interface ModelRequest {
  system: string;
  /** The conversation so far, a copy the adapter may keep. */
  messages: readonly ModelMessage[];
  tools: readonly ModelTool[];
}

/** The model's turn: text, tool calls, or both. No tool calls means the text is the final answer. */
export interface ModelReply {
  content: string;
  toolCalls: readonly ModelToolCall[];
}

export interface ModelAdapter {
  /** The name this model goes by in the registry and in results. */
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelReply>;
}

/**
 * The model could not be reached or gave an unusable reply (network, rate limit, a malformed
 * response). The runner records it as an error for that case, not as a wrong answer.
 */
export class ModelError extends Error {
  override readonly name = "ModelError";
}
