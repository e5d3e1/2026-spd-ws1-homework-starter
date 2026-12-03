# TASK-7 — Estimates in whole hours (spec)

- Ticket: [docs/tickets/TASK-7.md](../tickets/TASK-7.md)
- Status: **approved** (drafted by Claude Code (claude-opus-5-5), approved by @e5d3e1)

## Behaviour

`createTask` in `lib/tasks.ts` validates `estimateHours`:

- absent (`undefined`) or `null` → the task is stored with `estimateHours: null`;
- a JSON number that is an integer from 1 to 40 inclusive → stored as is;
- anything else (out of range, fractional, string, boolean, object, …) → `RuleViolation` with the message
  `estimateHours must be a whole number 1..40`; nothing is inserted.

`POST /api/tasks` already maps `RuleViolation` to **422** and a created task to **201**, so the route does not change.

## Open questions (decided)

1. **Explicit `"estimateHours": null`.** The ticket only says that omitting the field stays allowed. Today `null`
   is rejected by accident (`null < 1` is `true` in JS).
   **Decision: (a) treat `null` as omitted** → task created with `estimateHours: null`. Reason: the API itself
   returns `estimateHours: null` for such tasks, so a client may send back what it received.
   Rejected alternative: (b) reject `null` with 422.
2. **`3.0`.** After `JSON.parse`, `3.0` and `3` are the same number, so `3.0` is accepted. Not distinguishable, not
   tested separately.
3. **API-level check (AC 2).** The ticket requires unit tests only (AC 4). AC 2 is verified manually with `curl`
   against the dev server; the commands and outputs go into the evidence file.

## Acceptance criteria

1. `1` and `40` are accepted; `0`, `41`, `1.5`, `"3"` and `"abc"` are rejected with
   `estimateHours must be a whole number 1..40`, and no task is stored.
2. `POST /api/tasks` returns 422 for a rejected estimate and 201 for an accepted one.
3. A task without `estimateHours` (or with `null`, see decision 1) is created with `estimateHours: null`.
4. Every case in (1) has a unit test in `lib/tasks.test.ts`.

## Test list (`lib/tasks.test.ts`)

- accepts `1` → stored as `1`
- accepts `40` → stored as `40`
- rejects `0`, `41`, `1.5`, `"3"`, `"abc"` → throws `RuleViolation` with the exact message; `listTasks` is empty
- without `estimateHours` → `estimateHours: null`
- with `estimateHours: null` → `estimateHours: null`

Manual (evidence): `curl` POST with `{"title":"t","estimateHours":1.5}` → 422, with `{"title":"t","estimateHours":8}` → 201.

## Non-goals

- No database migration; the column check stays as it is.
- No UI change.
- No change to title rules or status transitions.
- No API route change.

## Approval

- Approved by: @e5d3e1, 2026-12-03
