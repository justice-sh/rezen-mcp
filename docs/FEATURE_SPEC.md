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

- **Dataset:** 30 to 50 prompts in JSONL, each with expected tool calls, expected answer checks computed from the synthetic dataset, and a category.
- **Categories:** discovery, lookup, ranking, ties, missing scores, ambiguity, cross-school refusal.
- **Metrics:** tool-selection accuracy, argument accuracy, answer correctness, refusal correctness, tool calls per task, latency.
- **Runs:** DeepSeek for now (ADR-026), a fixed dataset seed, repeated runs to show variance, and results committed with date and model identifiers. The runner is model-agnostic: another OpenAI-compatible model is one registry entry, and another API format is one new adapter.
- **Failures are published** with analysis, and fixes (usually to tool descriptions) are recorded.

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
