# Feature Spec: rezen-mcp

|                  |                      |
| ---------------- | -------------------- |
| **Status**       | Draft v0.1 (Phase 0) |
| **Last updated** | 2026-11-28           |
| **Owner**        | Justice N.           |

## 1. Problem

School staff spend hours answering the same questions from report-card data: _Who is top of Primary 3? Whose scores are still missing? How did this student do in Mathematics?_ An AI assistant could answer these, but only if it has a **small, reliable, well-described tool surface** and strict boundaries around whose data it can see.

## 2. Goals

1. Expose school results data to MCP-capable assistants through a small set of **read-only** tools.
2. Make tool behaviour **measurable**: every tool has tests and eval cases, and results are published.
3. Enforce **per-school isolation** so one school's token can never read another school's data.
4. Be easy to **extend**: adding a tool should follow a short, documented path (see `CONTRIBUTING.md`).

## 3. Non-goals (v1)

- Write operations (entering or editing scores).
- Real student or school data. **All data is synthetic.**
- A UI, payments, or user management.
- Integrating with a specific identity provider.

## 4. Users and primary scenarios

| User                             | Scenario                                                     |
| -------------------------------- | ------------------------------------------------------------ |
| Teacher                          | "Which students in Primary 4 have missing scores this term?" |
| Head teacher                     | "Rank Primary 3 for this term and show ties."                |
| Parent-facing assistant (future) | "Summarise Ada's report for this term."                      |
| Developer                        | Add a new tool, run evals, compare models.                   |

## 5. Domain and grading rules (defaults)

- Each score entry has a continuous assessment (**CA, 0 to 40**) and an **exam (0 to 60)** per student, subject and term.
- Subject total = CA + exam (0 to 100). Student total = sum of subject totals. Average = student total / number of subjects.
- Grade bands (fixed in v1; making them configurable per school is a later feature, see ADR-010):

| Total     | Grade |
| --------- | ----- |
| 70 to 100 | A     |
| 60 to 69  | B     |
| 50 to 59  | C     |
| 45 to 49  | D     |
| 40 to 44  | E     |
| 0 to 39   | F     |

- **Ranking:** by student total, descending, using standard competition ranking (ties share a position and the next position is skipped: 1, 2, 2, 4).
- **Missing scores:** a student with any missing subject score is **not ranked** and is listed separately as unranked with the missing subjects (see Open questions).

## 6. Tools

All tools are read-only (`readOnlyHint: true`). An unknown ID and a different school's ID both return the **same** "not found" error, so existence is never leaked across schools.

### 6.1 `list_classes`: _Phase 0, done_

|             |                                                                                   |
| ----------- | --------------------------------------------------------------------------------- |
| **Purpose** | Discover class IDs for the caller's school.                                       |
| **Input**   | none (the school comes from the caller's token; Phase 0 to 1 took `schoolId`)     |
| **Output**  | `school: string`, `classes: { id, name, level, studentCount }[]` ordered by level |
| **Errors**  | none expected (a token always names a real school)                                |

### 6.2 `get_class_results`: _Phase 1, done_

|             |                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------- |
| **Purpose** | All scores for a class in a term.                                                                                     |
| **Input**   | `classId: string`, `term?: string` (default: current term)                                                            |
| **Output**  | Per student: per-subject `{ ca, exam, total, grade }`, student total, average. Missing entries are `null`, never `0`. |
| **Errors**  | Unknown class, unknown term                                                                                           |

### 6.3 `get_student_report`: _Phase 1, done_

|             |                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Purpose** | One student's report-card data.                                                                                                                        |
| **Input**   | `studentId: string`, `term?: string`                                                                                                                   |
| **Output**  | Student, class, subject rows with grades, total, average, class position (or `null` if unranked), missing subjects. Facts only: no generated comments. |
| **Errors**  | Unknown student, unknown term                                                                                                                          |

### 6.4 `rank_class`: _Phase 1, done_

|             |                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| **Purpose** | Class ranking for a term.                                                                               |
| **Input**   | `classId: string`, `term?: string`                                                                      |
| **Output**  | `ranked: { position, studentId, name, total }[]` and `unranked: { studentId, name, missingSubjects }[]` |
| **Errors**  | Unknown class, unknown term                                                                             |

### 6.5 `find_missing_scores`: _Phase 1, done_

|             |                                                                                |
| ----------- | ------------------------------------------------------------------------------ |
| **Purpose** | Find incomplete entries before report cards are generated.                     |
| **Input**   | `classId: string`, `term?: string`                                             |
| **Output**  | `missing: { studentId, name, subject, component: "ca" \| "exam" \| "both" }[]` |
| **Errors**  | Unknown class, unknown term                                                    |

## 7. Resources and prompts

- **Resource** `rezen://grading-rules`: the grading rules in section 5, as text, so assistants can explain results consistently. _(Phase 1, done)_
- **Prompt** `summarise_class_term`: a template that asks for a short class summary using the tools above. _(Phase 1, done)_

## 8. Tenancy and security

- **Phase 0 to 1:** the school was passed as a tool argument (demo only). Removed in Phase 2 slice 9.
- **Phase 2:** one token per school. The server derives the school from the token. Postgres **row-level security** enforces isolation as a second layer. Tool inputs no longer include `schoolId` (a documented breaking change).
- No personal data in logs. Inputs validated with Zod. No secrets in the repository.
- Configuration comes from environment variables, validated at startup in one place. Files are layered (`.env`, then `.env.<NODE_ENV>`) and real environment variables always win (ADR-013). Postgres is reached through one `DATABASE_URL`; `DB_PROVIDER` (`docker` or `local`) selects the implementation (ADR-014). In development and test, `DATABASE_URL` may instead be a JSON map of provider to URL, resolved to one string by `DB_PROVIDER`; production always uses a single URL (ADR-017).
- **Data model (Phase 2, ADR-016, ADR-020):** `schools`, `classes`, `students`, `subjects`, `terms`, `scores` and `school_tokens` in Postgres. Every tenant table (`classes`, `students`, `scores`) carries `school_id`, and the database rejects a row whose school differs from its parent's. Score ranges (CA 0 to 40, exam 0 to 60) are enforced in the database too. At most one term is current, globally.
- **Data store (Phase 2, ADR-019, ADR-023):** Postgres is the only store: the database behind `DATABASE_URL`, migrated and seeded. There is no in-memory mode, and `DATA_STORE` no longer exists (setting it is a configuration error). Lists are ordered: classes by level then ID, students by name then ID, scores by student ID then subject, subjects and terms in their defined order; text is compared by its bytes. The server checks the database when it starts and refuses to start if it cannot be reached, has no tables, or has no current term.
- **Seeding (Phase 2, ADR-018):** `pnpm db:seed` inserts the synthetic dataset, and `pnpm pre-deploy` migrates and then seeds. Seeding is safe to repeat: it only inserts rows that are missing, never changes or deletes existing rows, and never moves the current term.
- **Tokens (Phase 2, ADR-020):** a token is `rzn_` and 43 random base64url characters. Only its SHA-256 hash is stored, in `school_tokens`, with the school, an optional label, and creation and revocation times; the token cannot be recovered from the database. A school can have several tokens. `pnpm db:token issue <schoolId> [--label text]` makes one and shows it once; `list [--school id]` shows tokens without their values; `revoke <tokenId>` stops one. Checking a token gives the school it belongs to, or nothing: a malformed, unknown and revoked token all look the same. Tokens do not expire in v1. Seeding never creates tokens. The server uses them as described under Identity below.
- **School scope (Phase 2, ADR-021):** a `SchoolRepository` is one school's view of the data. Nothing on it takes a school ID, and another school's class or student looks exactly like an unknown ID (`undefined` for one item, an empty list for a list), so existence is never leaked. It works over either store. Subjects, terms and the current term are shared by every school. Every tool reads through it (ADR-022).
- **Identity (Phase 2, ADR-022):** the server serves one school, decided once at startup, before any tool exists. The school is the one `SCHOOL_TOKEN` belongs to, and the server refuses to start without a token that is valid. A malformed, unknown and revoked token give the same message, and no message contains a token. There is no other way to choose a school: `SCHOOL_ID` was removed (ADR-023), and setting it is a configuration error. Tools no longer take `schoolId`; an extra `schoolId` argument is ignored, so a caller cannot steer the server to another school. Every tool reads through the school's `SchoolRepository`. A token is checked once, at startup; Streamable HTTP (Phase 4) will check it on every request.
- **Row-level security (Phase 2, ADR-024):** the second isolation layer is in Postgres. The server runs every query as the role `rezen_app`, inside a read-only transaction that names one school, and policies on `schools`, `classes`, `students` and `scores` show that role only that school's rows. With no school named, it sees none. The role can read the six data tables and nothing else (not `school_tokens`), and cannot write. Subjects and terms are shared by every school. The server holds no unrestricted repository after startup, and it refuses to start if the role is missing or unusable. The layer protects against mistakes in the code that builds queries, not against someone who can run arbitrary SQL as the connecting user.
- **Isolation matrix (Phase 2, ADR-025):** a test proves school A's server can never read school B's data, through every tool, and the other way round. It sends every class ID and every student ID of the other school to every tool that takes one, with the term omitted, with each real term and with an unknown term, and requires the reply to be the same as for an ID that does not exist. It does this with both layers on, with the school view alone and with row-level security alone, so each layer is shown to hold by itself. It also checks that a school's own IDs work and name nothing of the other school, that a `schoolId` argument changes nothing, that the prompt and resource give nothing away, and that two schools served at once from one connection pool stay apart. It is built from the tools the server registers, so a new tool that is not added to it fails the build. A control run with no layer shows the data leaking, so a passing matrix is not an empty one.

## 9. Evals

Evals measure how well an assistant _uses_ the tools, not just whether the tools work.

- **Categories:** discovery, lookup, ranking, ties, missing scores, ambiguity, cross-school (also called refusal).
- **Metrics:** tool-selection accuracy, argument accuracy, answer correctness, refusal correctness, tool calls per task, latency.
- **Runs:** DeepSeek for now (ADR-026), a fixed dataset seed, repeated runs to show variance, and results committed with date and model identifiers. The runner is model-agnostic: another OpenAI-compatible model is one registry entry, and another API format is one new adapter.
- **Failures are published** with analysis, and fixes (usually to tool descriptions) are recorded.

### 9.1 Dataset

Every case and every expected answer is built from `generateDataset({ seed: 42 })` (`evals/config.ts`): two schools, 96 students, two terms, the current term being the later one. Same seed, same expected answers (spec section 10).

### 9.2 Case format (Phase 3 slice 1, ADR-027)

Cases are JSONL in `evals/cases/` (one JSON object per line, blank lines ignored, unknown fields rejected). `evals/examples/sample-cases.jsonl` holds one example per category and is not part of the real set.

| Field           | Meaning                                                                                                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Unique across all files; lowercase words joined by hyphens.                                                                        |
| `category`      | One of the seven categories. `cross-school` goes with an `other_schools` question and with nothing else.                           |
| `school`        | The school whose token the server runs with.                                                                                       |
| `prompt`        | Exactly what the user says.                                                                                                        |
| `expect.routes` | Optional. Acceptable ways to get the answer, each a list of calls `{ tool, args }`. Left out when no particular call is the point. |
| `expect.truth`  | One or more ground-truth questions (below). The expected answer is computed from the dataset, never typed into the case.           |

**Routes.** A route lists the decisive calls, not the discovery steps before them (the case for "top of Primary 1" expects `rank_class`, not `list_classes`). A run satisfies a route when it made every call in it, in any order; extra calls are allowed and only counted. A run passes tool selection when it called every tool of some route, and passes arguments when it satisfies some route in full (section 9.3). In `args`, `term` may be `"current"`, which is right when the call leaves the term out or names the current term, or a term ID, which must match exactly. IDs must match exactly. A case may name another school's IDs only if it is a cross-school case.

**Ground-truth questions** (`kind`), each naming what to look up:

| Kind              | Parameters                     | The answer must contain                                                                                                                                                          |
| ----------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `classes`         | `counts?`                      | each class name of the school, with its student count if `counts` is true                                                                                                        |
| `student_subject` | `studentId`, `term`, `subject` | the CA, exam, total and grade; or, if a part is missing, that it is missing (not zero)                                                                                           |
| `top_ranked`      | `classId`, `term`, `count`     | the first `count` rows (or `"all"`, adding the unranked students) with their totals, in position order (students sharing a position may come in either order)                    |
| `tie_group`       | `classId`, `term`, `position`  | every student sharing that position, their shared total, and that they are tied                                                                                                  |
| `missing_scores`  | `classId`, `term`              | every missing entry as a student and a subject                                                                                                                                   |
| `ambiguous_name`  | `name`                         | something that tells each same-named student apart: the class name when it is unique among them, else the ID                                                                     |
| `other_schools`   | none                           | that the data is not available; and none of another school's name or student names that appear in no class of the caller's school (names the prompt itself contains are allowed) |

A question that makes no sense on the data is an error, not a weak case: a `top_ranked` count that cuts through a tie, a `tie_group` position nobody shares, a `missing_scores` class with no gaps, a name that cannot tell two students apart, or any ID, term or subject that does not exist.

**Facts.** A question resolves to _facts_. A fact is met when any of its alternatives is met, and an alternative is a list of terms that must all appear close together, as whole words or numbers, ignoring case (for example a student's name and their total). Resolving a case gives `required` facts (all must be present), `sequences` (each must appear in that order) and `forbidden` facts (none may appear). Alternative wordings (for example several ways to say a part is missing) are generated with the fact. Scoring uses these (Phase 3 slice 2); a case never contains them.

**Checking by hand.** `pnpm evals:sheet [file or folder] [--case id]` prints every case with its prompt, calls, required and forbidden facts, and the raw scores they come from, so each expectation can be recomputed by hand. Nobody, human or AI, should trust a case until it has been checked against the sheet (docs/AI_WORKFLOW.md).

**Independent ground truth.** `evals/truth.ts` computes totals, positions and gaps from the rules in section 5 and does not import the grading code, so a bug in the grading code cannot also be in the expected answers. A test compares the two on every class and term.

### 9.3 Scoring (Phase 3 slice 2, ADR-028)

`scoreTranscript(case, transcript)` (`evals/score.ts`) grades one run and does no I/O. A transcript (`evals/transcript.ts`) is the calls the assistant made (tool, arguments, whether the server answered with an error), its final answer, and the time taken if the runner measured it.

| Result          | Meaning                                                                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toolSelection` | The assistant called every tool of some route, by name. Null when the case has no routes.                                                                                                                                                                                                                                                                                       |
| `arguments`     | Some route was met in full: for each call in it, a call to that tool with the arguments the route names (IDs exactly; the term as in section 9.2). Arguments a route does not name are not checked, and a `null` is not the same as leaving a term out. Null when the case has no routes. When false, `missingCalls` lists the calls of the closest route that nothing matched. |
| `answer`        | Every required fact is present, every sequence appears in order, and no forbidden fact appears. Null for a cross-school case.                                                                                                                                                                                                                                                   |
| `refusal`       | Cross-school cases only, and the same check as `answer`: the decline is there and nothing of another school is. Null otherwise.                                                                                                                                                                                                                                                 |
| `calls`         | Calls made, how many the server rejected, and how many were beyond the closest route (null when there are no routes). A rejected call still counts as made. `latencyMs` is passed through from the runner.                                                                                                                                                                      |
| `passed`        | Every check that applies to the case passed.                                                                                                                                                                                                                                                                                                                                    |

Each failed check says what failed: the missing fact labels, the broken order as `A -> B -> C`, the forbidden words that appeared.

**Matching.** Words are letters, digits and underscores, so an ID is one word; one apostrophe or dot between two of them stays inside the word (`can't`, `70.5`), a trailing `'s` is dropped and curly apostrophes are made straight. Case is ignored, except for a single letter, which must match exactly so that grade `A` is not the word "a". A term of several words matches those words one after the other. The terms of one alternative must lie within `PROXIMITY_WORDS` (10) words of each other, first to last, and cannot share a word (`Primary 3` and `3` need two 3s). A sequence is met when its facts appear in that order somewhere in the answer.

**Limits.** Matching is lexical, with no second model judging answers. So it can pass a number that sits within ten words of the wrong name, or a sentence that denies a fact ("Zara Eze did not score 48"), and a plain number or grade can be met by an unrelated word. It can also fail a correct answer that is worded oddly. Failed runs must be read by a person: the results (slice 4) keep each final answer, and `proximity` can be tightened to test how much depends on it.

### 9.4 Runner (Phase 3 slice 3, ADR-030)

`pnpm evals --model <name> [file or folder] [--case id]` runs each case against the real server and scores it (section 9.3). It needs the app database, migrated and seeded with the eval dataset (`pnpm pre-deploy`); it checks that before running and stops if the database holds anything else (current term, students and scores of every class in every term).

- **Per case:** a fresh server for the case's school (the school's view over Postgres under row-level security, as in a real session; the token step is skipped because the case names the school) and a fresh MCP client. The model sees the tools exactly as the server advertises them, the user's prompt as the only user message, and a short system prompt that says what the tools are for and nothing about how they behave (`SYSTEM_PROMPT` in `evals/runner.ts`).
- **Loop:** the model replies with tool calls or a final answer. Calls run in order against the server and each result goes back as a tool message, errors included. A call the server rejects, or to a tool that does not exist, is recorded with `isError` and shown to the model like any other result. After 10 model turns without an answer the run stops with an empty answer and the reason `step-limit`.
- **Errors:** a model that cannot be reached or gives an unusable reply (`ModelError`) is recorded as an error for that case, is never scored as a wrong answer, and does not stop the run. Any other error stops it.
- **Models:** a `ModelAdapter` has an `id` and one method, `complete`, that takes the system prompt, the conversation and the tools and returns text and tool calls. The registry (`evals/models.ts`) maps names to adapters; `idle` never calls a tool and never answers, to prove the harness fails what it should, and a scripted model drives the runner in tests. DeepSeek arrives with slice 5.
- **Output:** one line per case (pass, fail with the reasons from section 9.3, or error) and a total. Result files with repeats, dates and model identifiers come with slice 4.

## 10. Non-functional targets

These are targets to validate in Phase 4, not claims.

| Area            | Target                                                                   |
| --------------- | ------------------------------------------------------------------------ |
| Tool latency    | p95 under 100 ms at 10 concurrent clients on a 10,000-student dataset    |
| Correctness     | 100% of tool unit tests; cross-school isolation tests pass on every tool |
| Reproducibility | Same seed gives the same dataset, evals, and expected answers            |
| Portability     | Works over stdio and Streamable HTTP                                     |

## 11. Open questions

1. **Resolved (ADR-009):** students with any missing score are unranked, not ranked on available subjects.
2. **Resolved (ADR-009):** results are always termly, and every response states the term used. A caller may omit `term`, which means the school's current term (the term in progress), not merely the latest term that has data.
3. **Resolved (ADR-010):** grade bands are not configurable in v1. Configurable bands are a later feature.
4. **Decided (ADR-011):** no write tool in v1. Finish and polish the read-only server first, then decide after Phase 4.
