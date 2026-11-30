# AI Workflow

AI assistants help build this project. This document defines how, so the work stays reviewable and honest.

## Principles

1. **Humans own decisions.** AI proposes; the maintainer decides. Direction-changing choices are recorded in `docs/DECISIONS.md` only after human approval.
2. **Spec before code.** AI is given the relevant section of `docs/FEATURE_SPEC.md` and the current phase from `docs/IMPLEMENTATION_PLAN.md`, and works within them.
3. **Small slices, one at a time.** Work is broken down as feature, phase, slice (see "How work is broken down" in `docs/IMPLEMENTATION_PLAN.md`). AI builds one slice, hands it over, and stops. It starts the next only after the maintainer has reviewed and committed it to the phase branch, and it does not pre-build later slices. Large AI-generated diffs are split before review.
4. **Verified, not trusted.** Nothing merges unless `pnpm check` passes and a human has read every changed line.
5. **No sensitive input.** No secrets, real student or school data, or real database URLs are ever put into prompts.

## The loop

1. Take the next slice of the current phase. At the start of a phase, propose the slice list and wait for the maintainer to confirm it. Each phase has one branch, `<author>-phase-<n>` (`<author>` is the person doing the work, so two people never share a branch name), and each slice is one commit on it. Once the first slice is pushed, open a draft pull request into `main`, so CI runs on every push.
2. Update the spec if behaviour changes (human reviews the spec diff first).
3. Ask the AI for tests first, or alongside the implementation.
4. Run `pnpm check`.
5. Read the full diff. Question anything surprising. Check library APIs against real documentation or the installed package, not memory.
6. Commit the slice to the phase branch with a Conventional Commit message. AI-assisted commits carry the trailer `Assisted-by: Claude`. Amend the commit while it is unpushed; once pushed, add a small follow-up commit instead of rewriting history.
7. Tick the task in the plan, and add a line to the plan's status log.
8. Check the phase branch (fresh clone of the branch, `pnpm check`) before starting the next slice.
9. When the phase is finished, mark the pull request ready for review and merge it with a merge commit, so the per-slice commits stay in history. Then check `main` the same way.

## Fixes outside the phase

A fix or change that is not part of the current phase gets its own branch (`<author>-<short-description>`), one commit per simple change, and its own pull request.

- **The fix does not need the phase's work.** Branch from `main`, fix, merge. Then bring it into the phase branch with `git merge main` and carry on.
- **The fix needs the phase's finished slices.** Commit the fix on the phase branch as its own commit and merge the phase branch. This ships every slice committed so far, so do it only when `main` is fine with them. Every commit passes `pnpm check` on its own, so the tip is always mergeable.

## Local commit notes

Commit messages and PR text are drafted in git-ignored files under `.local/`, so they stay out of the repository. They are never committed.

- `.local/<phase>.commit.md` (for example `.local/phase-3.commit.md`): one file per phase. It holds the phase branch name, one commit message per slice in order (the slice number as a heading, each message in its own code block), and the phase PR title and description, kept up to date as slices land. Delete or prune it once the phase is merged.
- `.local/commit.md`: fixes and changes outside a phase. It holds the branch name, commit message, PR title and description, each in its own code block. Replace its content when the next one comes.
- An agent working inside the clone creates and updates these files. An agent that cannot reach the folder gives the same text in its reply instead.

## What AI does here

- Drafts docs, tests, scaffolding and implementations for a task.
- Suggests designs and trade-offs, and flags risks.
- Reviews diffs and spots edge cases.

## What AI does not do here

- Decide scope or accept its own work.
- Merge or push without a human running the checks and reading the diff.
- Choose or store credentials.
- Write or edit eval expectations without a human verifying the ground truth.

## Lessons log

Real corrections and surprises, added as they happen. This is where honest reporting of AI mistakes lives.

| Date       | What happened                                                                                                                                                     | What changed                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 2026-11-20 | The plan assumed we might use a newer major SDK line. The npm registry showed the `latest` tag is a 1.x release.                                                  | Verified before building; recorded as ADR-002.                   |
| 2026-11-20 | Scaffold dependencies were installed at latest versions, and the toolchain was checked by running lint, typecheck, tests and build before anything was committed. | Pinned TypeScript to 5.x for a conservative toolchain (ADR-005). |
