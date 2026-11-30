import { EvalError } from "./errors.js";
import type { ModelAdapter } from "./model.js";
import { idleModel } from "./scripted-model.js";

/**
 * The models `pnpm evals --model <name>` can run, by name. `idle` checks the harness end to
 * end with no API (it should pass nothing). Slice 5 adds the OpenAI-compatible adapter and
 * DeepSeek as the first real entry.
 */
const MODELS: Record<string, () => ModelAdapter> = {
  idle: idleModel,
};

export function modelNames(): string[] {
  return Object.keys(MODELS).sort();
}

export function getModel(name: string): ModelAdapter {
  const make = MODELS[name];
  if (make === undefined) {
    throw new EvalError(
      `unknown model "${name}"; the available models are: ${modelNames().join(", ")}`,
    );
  }
  return make();
}
