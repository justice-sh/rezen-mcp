import type { ModelAdapter, ModelReply, ModelRequest } from "./model.js";

/** A reply, or a function that makes one from what the model was just sent. */
export type ScriptStep = ModelReply | ((request: ModelRequest) => ModelReply);

export interface ScriptedModel extends ModelAdapter {
  /** Every request received, in order. */
  readonly requests: readonly ModelRequest[];
}

/**
 * A model that follows a script, for testing the runner and the scorer without an API
 * (ADR-030). Running out of script throws a plain error, so a test that expected fewer
 * model turns fails loudly instead of recording a wrong answer.
 */
export function scriptedModel(steps: readonly ScriptStep[], id = "scripted"): ScriptedModel {
  const requests: ModelRequest[] = [];
  return {
    id,
    requests,
    complete(request) {
      const step = steps[requests.length];
      requests.push(request);
      if (step === undefined) {
        return Promise.reject(
          new Error(`The scripted model ran out of replies at turn ${requests.length}.`),
        );
      }
      return new Promise((resolve) => resolve(typeof step === "function" ? step(request) : step));
    },
  };
}

/** A model that never calls a tool and never answers: the floor every real model must beat. */
export function idleModel(): ModelAdapter {
  return { id: "idle", complete: () => Promise.resolve({ content: "", toolCalls: [] }) };
}
