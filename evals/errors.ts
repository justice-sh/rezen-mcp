/** Thrown when an eval run cannot start or cannot be trusted: a stale database, an unknown model. */
export class EvalError extends Error {
  override readonly name = "EvalError";
}
