# Decision Log

An **ADR** (Architecture Decision Record) is a short note on one decision that shapes the project: the situation, what was decided, and what follows from it. Keep each entry to three sentences, one per field, and leave detail to the spec, the code and git history. New decisions get the next number. A decision is never deleted: if it changes, add a new entry and mark the old one **Superseded**.

## ADR-001: Synthetic data only

- **Status:** Accepted (2026-11-20)
- **Context:** The repository is public and the project is inspired by real school report-card workflows.
- **Decision:** All data comes from a deterministic generator; no real student, school or staff data goes in the repo, issues, commits or prompts.
- **Consequences:** Tests and evals are reproducible and carry no privacy risk, but real-world edge cases (missing scores, ties) must be modelled on purpose.

## ADR-002: MCP TypeScript SDK 1.x line

- **Status:** Accepted (2026-11-20)
- **Context:** The npm `latest` tag of `@modelcontextprotocol/sdk` is a 1.x release.
- **Decision:** Use `@modelcontextprotocol/sdk` 1.x with `McpServer`, `registerTool` and Zod schemas.
- **Consequences:** A stable, documented API; a move to a newer major line would get its own ADR.

## ADR-003: Read-only tools in v1

- **Status:** Accepted (2026-11-20)
- **Context:** Write tools raise consent, audit and safety questions that would dominate the project.
- **Decision:** All v1 tools are read-only and annotated `readOnlyHint: true`.
- **Consequences:** A smaller attack surface and simpler evals; a guarded write tool may be reconsidered after Phase 4 (ADR-011).

## ADR-004: Repository interface, in-memory first

- **Status:** Accepted (2026-11-20); the in-memory implementation is superseded by ADR-023 (the interface stays)
- **Context:** Tools and evals needed to work before a database existed.
- **Decision:** Tools depend on a `Repository` interface, first implemented in memory and later in Postgres against the same contract tests.
- **Consequences:** Fast early tests and a clean swap, at the risk of an interface shaped by in-memory convenience.

## ADR-005: Strict TypeScript, Vitest, ESLint, Node 22

- **Status:** Accepted (2026-11-20); the Node version part is superseded by ADR-008
- **Context:** The project wants early error detection and fast feedback from a conservative toolchain.
- **Decision:** Use `strict` plus `noUncheckedIndexedAccess`, Vitest (including tests through a real in-memory MCP client), ESLint with typescript-eslint, TypeScript pinned to 5.x, and Node 22 in CI and `.nvmrc`.
- **Consequences:** Mistakes surface early; revisit the TypeScript major version when convenient.

## ADR-006: Spec-first, phase-based delivery with written AI rules

- **Status:** Accepted (2026-11-20)
- **Context:** AI-assisted work needs a reviewable history of intent, not just code.
- **Decision:** `docs/FEATURE_SPEC.md` leads, `docs/IMPLEMENTATION_PLAN.md` defines phases with exit criteria, and `docs/AI_WORKFLOW.md` defines how AI is used and reviewed.
- **Consequences:** Intent is reviewable, at the cost of keeping the docs in sync with the code.

## ADR-007: pnpm as the package manager

- **Status:** Accepted (2026-11-20)
- **Context:** The maintainer prefers pnpm; the scaffold started on npm and was switched before the first commit.
- **Decision:** Use pnpm with the version pinned in `packageManager`, the lockfile committed, `--frozen-lockfile` in CI, and dependency install scripts blocked by default (`allowBuilds` in `pnpm-workspace.yaml`, which denies esbuild's).
- **Consequences:** Installs are reproducible, and any new dependency that needs a build script must be approved deliberately.

## ADR-008: Node.js 26 (LTS)

- **Status:** Accepted (2026-11-20)
- **Context:** ADR-005 pinned Node 22, which as far as we know reaches end of life in April 2027, while Node 26 enters LTS in October 2026 and lasts until April 2029.
- **Decision:** Use Node 26 in CI, `.nvmrc` and `engines` (`>=26`), pin an exact major rather than `lts/*`, and review it each October. This supersedes the Node 22 part of ADR-005.
- **Consequences:** A longer support window and the same runtime locally and in CI, but contributors on older Node versions must upgrade.

## ADR-009: Missing scores leave a student unranked; term defaults to the current term

- **Status:** Accepted (2026-11-20)
- **Context:** The spec left open how to rank students with missing scores and how `term` works, and results are termly: a school never operates without a term.
- **Decision:** A student with any missing score has no total, average or position and is reported as unranked with the missing subjects, never as zero; an omitted `term` means the school's current term, not the latest term with data; every response states the term it used.
- **Consequences:** Rankings never silently reward or punish incomplete data, and omitting the term is safe at the start of a term; a partial ranking would need a new tool or option, out of scope for v1.

## ADR-010: Grade bands are fixed in v1

- **Status:** Accepted (2026-11-20)
- **Context:** Schools may want different grade bands, but configuration adds storage, validation and authorization work.
- **Decision:** Grade bands are the fixed defaults in the feature spec (A 70 to 100 down to F 0 to 39).
- **Consequences:** Simpler tools, tests and evals now; configurable bands will need their own ADR.

## ADR-011: No write tool in v1; revisit after Phase 4

- **Status:** Accepted (2026-11-21)
- **Context:** Write tools need authorization, an audit trail, undo, concurrency handling and state-changing evals, which would dominate a small project (open question 4).
- **Decision:** No write tool in v1; finish the read-only server first and decide after Phase 4.
- **Consequences:** A smaller attack surface and simpler evals now; a later write tool gets its own spec section, authorization design and ADR.

## ADR-012: MCP Inspector for manual inspection

- **Status:** Accepted (2026-11-22)
- **Context:** There was no quick way for a person to try the tools, resource and prompt by hand.
- **Decision:** Add `@modelcontextprotocol/inspector` as an exact-pinned dev dependency with a `pnpm inspector` script, and disable its install script in `allowBuilds`.
- **Consequences:** One command opens a browser UI over stdio with synthetic data; it is a manual tool outside `pnpm check` and CI, and remote inspection waits for Phase 4.

## ADR-013: Layered environment configuration, validated once

- **Status:** Accepted (2026-11-22)
- **Context:** Phase 2 adds a database URL, a provider choice and later tokens, so configuration needs one validated place with per-environment overrides.
- **Decision:** `src/config` reads `.env`, then an optional `.env.<NODE_ENV>`, then real environment variables (which win), and validates everything at once against one Zod schema, using Node's `util.parseEnv` instead of `dotenv`.
- **Consequences:** Environment files stay small and a new variable is one line in the schema; `util.parseEnv` should be rechecked when the Node line changes.

## ADR-014: Postgres through `postgres` and Drizzle; one URL, a docker or local provider

- **Status:** Accepted (2026-11-22)
- **Context:** Developers should be able to run against Docker or a locally installed Postgres without the rest of the code caring.
- **Decision:** Use the `postgres` driver and Drizzle ORM, one `DATABASE_URL`, and `DB_PROVIDER` (`docker` by default, or `local`) to pick a `Database` implementation that differs only in its connection hints; `docker-compose.yml` uses host port 15432 so it does not clash with a local Postgres.
- **Consequences:** The app, scripts and tests run on either Postgres by changing two variables, and hosted Supabase later is just another `DATABASE_URL`.

## ADR-015: One throwaway database per test file, behind a test-mode guard

- **Status:** Accepted (2026-11-23)
- **Context:** Tests need a real Postgres, run in parallel, and must never touch a development or production database.
- **Decision:** Each test file gets its own throwaway database, created from a base test database and dropped afterwards, and every helper refuses to run unless `NODE_ENV` is `test` and the database name contains `test`; `pnpm test:db:setup` creates the base and `pnpm test:db:purge` cleans up after a crash.
- **Consequences:** Test files share no state, but `pnpm test` now needs a reachable Postgres (CI uses a service container) and each file pays for creating a database.

## ADR-016: Schema in Drizzle with generated migrations; `school_id` on every tenant table

- **Status:** Accepted (2026-11-23)
- **Context:** Phase 2 needs a persistent schema, a repeatable way to apply it, and a shape that makes school isolation easy to enforce and prove.
- **Decision:** The schema is `src/db/schema.ts` (Drizzle), migrations are generated SQL committed in `drizzle/` and applied by `pnpm db:migrate`, and `classes`, `students` and `scores` each carry `school_id` with composite foreign keys, so the database refuses a row filed under the wrong school.
- **Consequences:** Row-level security can filter on one column of the row itself, at the cost of a redundant `school_id` that the seed and any write path must fill; the current term is global, and the database allows at most one, not at least one.

## ADR-017: `DATABASE_URL` may map each provider to a URL (development and test only)

- **Status:** Accepted (2026-11-25). Extends ADR-013 and ADR-014; neither is superseded.
- **Context:** A developer with both a Docker and a local Postgres had to edit `DATABASE_URL` every time they changed `DB_PROVIDER`.
- **Decision:** `DATABASE_URL` may be one URL or a JSON map of provider to URL, which the config schema reduces to the single URL for `DB_PROVIDER`; the map form is rejected when `NODE_ENV` is `production`.
- **Consequences:** `DB_PROVIDER` alone switches providers and production is unchanged, but a bad map entry is reported without saying which one.

## ADR-018: An idempotent seed, run on every deploy by `pre-deploy`

- **Status:** Accepted (2026-11-25)
- **Context:** The repository and isolation tests need the synthetic dataset in a database, and every deploy must set one up the same way whether or not it already has data.
- **Decision:** `pnpm db:seed` inserts the generated dataset with insert-or-ignore, in one transaction, never overwriting or deleting, and `pnpm pre-deploy` runs `db:migrate` then `db:seed` (hyphenated because pnpm runs a `predeploy` script only before `deploy`).
- **Consequences:** Running it on every deploy is safe, but a changed dataset does not reach an already seeded database until it is reset, which is deliberate; seeding production with synthetic data is acceptable only because there is no real data (ADR-001).

## ADR-019: `PostgresRepository` and a `DATA_STORE` switch; one defined order for every list

- **Status:** Accepted (2026-11-25); the `DATA_STORE` switch and the in-memory implementation are superseded by ADR-023 (the defined order stays)
- **Context:** Postgres does not keep insertion order, so without a defined order the same data could give different tool answers.
- **Decision:** `PostgresRepository` implements `Repository` with Drizzle, every list has one documented order compared bytewise (`collate "C"`), and a `DATA_STORE` switch (default `memory`) chose the store.
- **Consequences:** One contract test, with expected answers computed from the dataset, proved both stores agree; until per-school tokens arrived, any caller could read any school on Postgres, acceptable only because the data is synthetic and local.

## ADR-020: Per-school tokens, stored only as hashes, issued by a command and never seeded

- **Status:** Accepted (2026-11-25)
- **Context:** The server needs per-school tokens, and a leaked copy of the database must not hand out working credentials.
- **Decision:** A token is `rzn_` plus 32 random bytes, stored only as its SHA-256 hash in `school_tokens` and shown once by `pnpm db:token issue`; malformed, unknown and revoked tokens all fail the same way, and seeding never creates tokens, which replaces the expectation in ADR-018.
- **Consequences:** A copy of the database cannot be used to sign in; a lost token is replaced rather than recovered, and tokens do not expire in v1.

## ADR-021: A school-scoped repository; another school's ID looks like an unknown ID

- **Status:** Accepted (2026-11-26)
- **Context:** The spec says a school can never read another school's data and that another school's ID looks like an unknown ID, but every tool took `schoolId` from the caller.
- **Decision:** `scopeToSchool(repo, schoolId)` returns a `SchoolRepository` that takes no school ID and keeps the real repository in a private field, so another school's class, student or score list gives exactly what an unknown ID gives.
- **Consequences:** Isolation no longer depends on each tool remembering a check, at the cost of a few extra reads per call; this is the first of the spec's two layers, and row-level security is the second.

## ADR-022: The server serves one school, decided at startup; tools take no `schoolId`

- **Status:** Accepted (2026-11-26); the in-memory `SCHOOL_ID` part is superseded by ADR-023 (the token part stays)
- **Context:** Tools took a `schoolId` from the caller, so on Postgres any caller could read any school.
- **Decision:** `openSchoolAccess` runs once at startup, verifies `SCHOOL_TOKEN`, takes the school from it and hands `createServer` a `SchoolRepository`; no tool takes a `schoolId` any more (an extra one is ignored), and a missing, malformed, unknown or revoked token stops the server at startup.
- **Consequences:** One process serves one school, and revoking a token takes effect on the next start because it is checked only at startup (Streamable HTTP in Phase 4 will check every request).

## ADR-023: Postgres is the only store; the in-memory store and `DATA_STORE` are removed

- **Status:** Accepted (2026-11-27). Supersedes the in-memory implementation of ADR-004, the `DATA_STORE` switch of ADR-019 and the in-memory `SCHOOL_ID` part of ADR-022.
- **Context:** The in-memory store was the first implementation, but it has no tokens or tenancy and can never have row-level security, so it was a second code path with no security.
- **Decision:** Delete `InMemoryRepository`, `DATA_STORE` and `SCHOOL_ID` (naming either variable is a configuration error, not a silent no-op), keep the `Repository` interface and the list order, and always require `SCHOOL_TOKEN`; tests now seed a throwaway Postgres.
- **Consequences:** Everything that runs the server needs a migrated, seeded Postgres and a token, so there is no zero-setup demo mode and the server cannot start without security by accident.

## ADR-024: Row-level security through a restricted role and a per-transaction school

- **Status:** Accepted (2026-11-27)
- **Context:** Isolation needs a second layer inside Postgres, but Postgres skips row-level security for superusers and table owners, which is how Docker, CI, seeding and migrations connect.
- **Decision:** A hand-written migration creates the no-login role `rezen_app` with `SELECT` only on the school tables (not `school_tokens`) and a policy on each tenant table that matches `school_id` to a per-transaction `app.school_id`; every server read runs in a read-only transaction as that role, and `DataStore.repositoryFor(schoolId)` replaces the unrestricted repository.
- **Consequences:** Postgres hides other schools' rows even if the application layer is wrong, but it cannot stop someone who can run arbitrary SQL as the connecting user (a Phase 4 deployment decision), and each read costs extra round trips.

## ADR-025: The isolation matrix: every tool, every ID of the other school, each layer alone and both

- **Status:** Accepted (2026-11-28); completes Phase 2
- **Context:** The spec requires a test proving school A's token can never read school B's data through any tool, with each layer holding on its own.
- **Decision:** `tests/isolation-matrix.test.ts` sends every ID of the other school to every registered tool under three settings (both layers, school view only, row-level security only) and requires the same error as for an unknown ID; a new tool fails the test until it is added to the matrix.
- **Consequences:** Breaking either layer alone now fails the matrix; the limits are two schools, a check that relies on IDs embedding the school ID, and a token checked only at startup, so Phase 4 HTTP needs the matrix per request.

## ADR-026: Evals run on DeepSeek alone for now, behind a model-agnostic runner

- **Status:** Accepted (2026-11-28); changes the "at least two models" target in the spec and plan
- **Context:** The plan asked for at least two models, but the maintainer will use DeepSeek alone for now and wants to test other models later.
- **Decision:** The runner talks to models through a `ModelAdapter` interface and a registry of named models, with one OpenAI-compatible adapter and DeepSeek as the first entry; repeated runs, not a second model, show variance.
- **Consequences:** Phase 3 can finish with one model, but the results cannot show how models differ until another is added, which is one registry entry or one new adapter.

## ADR-027: Eval cases name a ground-truth question; the answer comes from an oracle that does not use the grading code

- **Status:** Accepted (2026-11-28)
- **Context:** Eval expectations must be right and must stay right when the dataset or the grading rules change, and a person has to be able to check them.
- **Decision:** A case holds a prompt, acceptable tool-call routes and one or more ground-truth questions (`top_ranked`, `tie_group` and so on); `evals/truth.ts` computes the required, ordered and forbidden facts from the seeded dataset (seed 42) with its own implementation of the rules in the spec, and `pnpm evals:sheet` prints the data behind every expectation.
- **Consequences:** No expected number is ever typed into a case, and a bug in `src/domain/grading.ts` cannot hide in the expectations because a test compares the two on every class and term; the cost is a second, small implementation of the grading rules to keep in step, and a question that does not fit the dataset (a cut through a tie, a class with no gaps) is an error rather than a weak case.

## ADR-028: Scoring is lexical and graded per transcript, with tool selection and arguments kept apart

- **Status:** Accepted (2026-11-29); changes one sentence of spec 9.2
- **Context:** Slice 1 gave every case its facts and routes but not how close terms must be, what counts as a match, or how the metrics split. The spec said a run "passes tool selection when it satisfies any route", and a route includes arguments, so argument accuracy could not be reported on its own.
- **Decision:** `scoreTranscript` grades one transcript with no I/O. Tool selection compares tool names, arguments compare whole routes, and a cross-school case is scored as a refusal instead of an answer. Facts are whole words within 10 words of each other that cannot share a word, case is ignored except for a single letter (grade `A` is not "a"), and no model judges answers.
- **Consequences:** Scoring is cheap, repeatable and explains every failure, and the 10 words are one constant. The cost is false passes (a number near the wrong name, a sentence that denies a fact) and false failures (an oddly worded correct answer), so failures are read by a person, and the results keep each final answer.

## ADR-029: One branch per phase, one commit per slice

- **Status:** Accepted (2026-11-29); changes the one-pull-request-per-slice rule in the plan
- **Context:** A branch and a merge for every slice made small, reviewable changes cost more in overhead than they were worth.
- **Decision:** A phase lives on one branch (`<author>-phase-<n>`) with one commit per slice, merged to `main` with a merge commit, and anything outside the phase gets its own branch; the phase's pull request is opened as a draft after the first slice is pushed, so the unchanged CI (pull requests, and pushes to `main`) checks every push.
- **Consequences:** Reviewers can still go commit by commit and `main` takes fewer merges, and CI needs no special trigger, but a pushed commit is corrected with a follow-up commit rather than rewritten, and a fix to `main` mid-phase must be merged into the phase branch with `git merge main`.

## ADR-030: The runner talks to models through a small adapter and to the server through a real MCP client

- **Status:** Accepted (2026-11-30)
- **Context:** Evals must measure what an assistant does with the tools the server really advertises, with any model, and without an API key in tests. Slice 5 adds the first real model, so the interface had to exist first.
- **Decision:** `ModelAdapter.complete(system, messages, tools)` returns text and tool calls, and nothing else about a provider leaks past it. Each case runs on a fresh in-memory MCP session of the real server for the case's school, over the same school view and row-level security as production, with the token step skipped. A scripted model tests the loop and an `idle` model proves the harness fails a model that does nothing. A database that does not hold the seed-42 dataset stops the run, and a model that cannot be reached is an error, never a wrong answer.
- **Consequences:** Adding a model is a registry entry or one adapter, and the loop, the scorer and the tests do not change. Token checking is not exercised by evals (it has its own tests), the runner has no retries or rate limiting until a real adapter needs them, and one fixed system prompt is part of what the results measure.
