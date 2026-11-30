# Agent instructions

Read [`docs/AI_WORKFLOW.md`](docs/AI_WORKFLOW.md) before changing anything, and follow it. In short:

- Work one slice at a time, as one commit on the phase branch (`<author>-phase-<n>`). Do not build later slices ahead of time.
- Spec first: [`docs/FEATURE_SPEC.md`](docs/FEATURE_SPEC.md) and [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) describe the behaviour and the plan. Update them with the change.
- Run `pnpm check` before every commit. Use `pnpm`, never npm.
- All data is synthetic. Never add real student or school data, secrets or real database URLs.
- Draft commit messages and PR text in `.local/`, as described under "Local commit notes" in `docs/AI_WORKFLOW.md`. Never commit `.local/`.
