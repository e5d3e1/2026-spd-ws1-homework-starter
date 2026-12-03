# Evidence — TASK-7 whole-hours

- Revision: `4b28e33df4ba368acd2917f0e9b498da8896d16a` (`git rev-parse HEAD` before writing this file; working tree
  clean except the untracked IDE folder `.idea/`)
- Ran: 2026-12-03 16:14 EET, macOS 27.2.1, Node v24.23.0
- Who ran it: Claude Code (claude-opus-5-5), driven by @e5d3e1
- Spec: [docs/specs/TASK-7.md](../../specs/TASK-7.md)

## `npm test`

```text
> ws1-homework-starter@0.1.0 test
> vitest run


 RUN  v5.1.0 /Users/vitalii/workspace/courses/ai/team-ai-eng/2026-spd-ws1-homework-starter


 Test Files  1 passed (1)
      Tests  13 passed (13)
   Start at  16:14:33
   Duration  120ms (tests 40%, import 31%, transform 18%, worker 11%)
```

Exit code: 0

## `npx vitest run --reporter=verbose` (per-test list, maps to the spec's test list)

```text
 RUN  v5.1.0 /Users/vitalii/workspace/courses/ai/team-ai-eng/2026-spd-ws1-homework-starter

 ✓ lib/tasks.test.ts > tasks > creates a task in todo 3ms
 ✓ lib/tasks.test.ts > tasks > rejects an empty title 1ms
 ✓ lib/tasks.test.ts > tasks > follows todo → doing → done and keeps done final 1ms
 ✓ lib/tasks.test.ts > tasks > does not skip doing 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > accepts 1 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > accepts 40 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > rejects 0 and stores nothing 1ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > rejects 41 and stores nothing 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > rejects 1.5 and stores nothing 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > rejects "3" and stores nothing 1ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > rejects "abc" and stores nothing 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > stores null when estimateHours is omitted 0ms
 ✓ lib/tasks.test.ts > estimateHours (TASK-7) > treats an explicit null as omitted 0ms

 Test Files  1 passed (1)
      Tests  13 passed (13)
   Start at  16:14:55
   Duration  106ms (tests 42%, import 32%, transform 17%, worker 9%)
```

Exit code: 0

## `npm run typecheck`

```text
> ws1-homework-starter@0.1.0 typecheck
> tsc --noEmit
```

Exit code: 0

## Manual API check (AC 2, AC 3) — `POST /api/tasks`

Dev server: `DB_FILE=/tmp/task7-evidence.db npm run dev -- -p 3007` (fresh temporary DB, deleted afterwards).

```text
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":1}' -w ' HTTP %{http_code}'
{"id":1,"title":"t","status":"todo","assignee":null,"estimateHours":1,"createdAt":"2026-12-03T14:14:49.933Z"} HTTP 201
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":40}' -w ' HTTP %{http_code}'
{"id":2,"title":"t","status":"todo","assignee":null,"estimateHours":40,"createdAt":"2026-12-03T14:14:49.947Z"} HTTP 201
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":0}' -w ' HTTP %{http_code}'
{"error":"estimateHours must be a whole number 1..40"} HTTP 422
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":41}' -w ' HTTP %{http_code}'
{"error":"estimateHours must be a whole number 1..40"} HTTP 422
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":1.5}' -w ' HTTP %{http_code}'
{"error":"estimateHours must be a whole number 1..40"} HTTP 422
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":"3"}' -w ' HTTP %{http_code}'
{"error":"estimateHours must be a whole number 1..40"} HTTP 422
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":"abc"}' -w ' HTTP %{http_code}'
{"error":"estimateHours must be a whole number 1..40"} HTTP 422
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t"}' -w ' HTTP %{http_code}'
{"id":3,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T14:14:50.015Z"} HTTP 201
$ curl -s -X POST http://localhost:3007/api/tasks -H 'content-type: application/json' -d '{"title":"t","estimateHours":null}' -w ' HTTP %{http_code}'
{"id":4,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T14:14:50.027Z"} HTTP 201
$ curl -s http://localhost:3007/api/tasks
[{"id":1,"title":"t","status":"todo","assignee":null,"estimateHours":1,"createdAt":"2026-12-03T14:14:49.933Z"},{"id":2,"title":"t","status":"todo","assignee":null,"estimateHours":40,"createdAt":"2026-12-03T14:14:49.947Z"},{"id":3,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T14:14:50.015Z"},{"id":4,"title":"t","status":"todo","assignee":null,"estimateHours":null,"createdAt":"2026-12-03T14:14:50.027Z"}]
```

Rejected estimates are not stored: the final list holds only the four accepted tasks (ids 1–4).

## Not verified

- Tests and typecheck ran locally only; this repo has no CI job that runs them (the trace gate checks traceability,
  not tests).
- API checked against `next dev` only, not a production build (`next build && next start`).
- Ran on macOS only.
