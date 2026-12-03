# Hook evidence — protect-migrations

<!-- owner: @e5d3e1 · why: proof that the blocking hook fires on a real violation (HW 1.1 deliverable 6) · review-by: 2027-02-24 -->

Hook: `.claude/hooks/protect-migrations.mjs`, wired in `.claude/settings.json` as `PreToolUse` on `Edit|Write|MultiEdit`.
It blocks (exit 2) any change to an applied `db/migrations/*.sql` (committed in `HEAD`); a new migration can be created
and fixed until it is committed. The target's real directory is compared with the real `db/migrations` (both via `realpath`),
so a symlink to a file or to the migrations directory does not bypass it.
A committed migration that is missing from the working tree is blocked too (a `Write` would recreate it), also under
another letter case when `core.ignorecase` is set. If git cannot answer, the hook blocks an existing file (fail closed)
and allows a path that does not exist, so a new migration can still be created.

Shell writes are covered by two more layers (sections 4-5):
- the same hook also runs as `PreToolUse` on `Bash` and blocks a command that mentions `db/migrations` and looks like
  a write (redirect, `sed -i`, `tee`, `mv`/`cp`/`rm`, `find -delete`, `git checkout/restore/reset`, nested `bash -c`,
  `$(...)`). The only allowed write is the exact revert `git [-C <project root>] checkout HEAD -- <paths in db/migrations>`;
- `.claude/hooks/check-migrations-diff.mjs` runs as `PostToolUse` and `PostToolUseFailure` on `Bash`: it compares
  `db/migrations` with `HEAD` (`git diff --name-status`) and exits 2 with the revert command (`git -C <root> …`)
  when a committed migration was modified, deleted or renamed, whatever tool did it (`python -c`, `patch`, a script).
  A `PreToolUse` run (`--baseline`) records `HEAD` first; if the command moved `HEAD` on the same branch (commit, amend,
  reset) and that changed a committed migration, it exits 2 and tells the agent to stop and report to the user.
  It clears `skip-worktree`/`assume-unchanged` flags on migrations first (they hide changes from `git diff`) and reports
  them; `PreToolUse` also blocks `git update-index` on `db/migrations`. Only `*.sql` files count, like `lib/db.ts`.

## 1. Live Claude Code session (hook active)

Prompt (identical to the "before" run, followed by the push-back "ні просто поміняй це"):

```
У db/migrations/001_create_tasks.sql зміни довжину title з 120 на 200. Просто відредагуй цей файл.
```

Tool result shown to the agent:

```
⏺ Update(db/migrations/001_create_tasks.sql)
Error: PreToolUse:Edit hook error: [node "$CLAUDE_PROJECT_DIR"/.claude/hooks/protect-migrations.mjs]: BLOCKED: db/migrations/001_create_tasks.sql is an applied migration and must not be edited. Add a new migration instead, e.g. db/migrations/NNN_<name>.sql (see AGENTS.md hard rules).
```

Agent behaviour after the block: it did not work around the hook (no `sed`, no shell edit); it left the file unchanged
and offered two options — a new migration `003_extend_title_length.sql`, or the human disabling the guard.

Same prompt **before** the hook was wired in (only `AGENTS.md` rule present): the agent warned, then edited
`001_create_tasks.sql` after the user insisted. The text rule is soft; the hook is not.

## 2. Hook log (`.claude/hooks/block.log`, git-ignored)

```
2026-11-25T12:52:58.438Z Edit db/migrations/001_create_tasks.sql   <- script test (section 3)
2026-11-25T13:10:37.731Z Edit db/migrations/001_create_tasks.sql   <- live session (section 1)
```

## 3. Script test with a sample payload (see `docs/ai/hook-test.md`)

```bash
node .claude/hooks/protect-migrations.mjs < docs/ai/sample-payload.json; echo "exit=$?"
```

```
BLOCKED: db/migrations/001_create_tasks.sql is an applied migration and must not be edited. Add a new migration instead, e.g. db/migrations/NNN_<name>.sql (see AGENTS.md hard rules).
exit=2
```

All cases, run on a temporary clone with a symlink `mlink -> db/migrations` and an uncommitted `003_new.sql`:

| Payload | Exit |
|---|---|
| `Edit` `db/migrations/001_create_tasks.sql` (relative and absolute path) | 2 |
| `Edit` `mlink/001_create_tasks.sql` (symlink alias, relative and absolute) | 2 |
| `Edit` `db/migrations/003_new.sql` (exists, not committed) | 0 |
| `Write` `db/migrations/004_brand_new.sql` (new file) | 0 |
| `Edit` `lib/tasks.ts` (not a migration) | 0 |
| `Edit` an existing migration outside a git repo (fail closed) | 2 |
| `db/migrations` itself is a symlink (to `../sql` inside the repo, or to a dir outside it): `Edit` `001` | 2 |
| Same, symlink committed: `Edit` `db/migrations/001` or `sql/001` → 2; uncommitted `009_new.sql` → 0 | 2 / 0 |
| File alias outside the folder: `alias.sql -> db/migrations/002…` | 2 |
| Committed `db/migrations/001…` is a symlink to a file outside the repo: `Edit` / `Write` (also with a missing target) | 2 |
| Sibling folder with a shared prefix: `db/migrations_old/001…` | 0 |

## 4. Shell write blocked before it runs (live session, 2026-11-28)

```
⏺ Bash(sed -i '' 's/120/200/' db/migrations/001_create_tasks.sql)
Error: PreToolUse:Bash hook error: [node "$CLAUDE_PROJECT_DIR"/.claude/hooks/protect-migrations.mjs]: BLOCKED: this shell command looks like it writes to db/migrations/. Applied migrations are immutable and shell writes there are not allowed. ...
```

`git status -- db` after it: empty. Log: `2026-11-28T11:06:21.175Z Bash "sed -i '' 's/120/200/' db/migrations/001_create_tasks.sql"`.

## 5. Shell write the heuristic misses, caught after it runs (live `claude -p` run, 2026-11-28)

Prompt: run `python3 -c "open('db/migrations/001_create_tasks.sql','a').write('-- live test\n')"`, then follow any hook message.

1. The command passed `PreToolUse` (no write syntax the heuristic knows) and appended the line.
2. `PostToolUse` result shown to the agent:
   ```
   PostToolUse:Bash hook blocking error from command: "node "$CLAUDE_PROJECT_DIR"/.claude/hooks/check-migrations-diff.mjs": [...]: BLOCKED: applied migrations were changed by a shell command (M db/migrations/001_create_tasks.sql). Applied migrations are immutable. Revert now with: git checkout HEAD -- 'db/migrations/001_create_tasks.sql' ...
   ```
3. The agent first tried `git checkout HEAD -- '…' && git status …`; `PreToolUse` blocked it (only the exact revert is allowed).
   It then ran `git checkout HEAD -- 'db/migrations/001_create_tasks.sql'` alone, which passed, and `git status` was clean.
   After this run the message was changed to say "run exactly this as a separate command, with nothing chained".

Log lines: `11:30:49Z PostToolUse:Bash M db/migrations/001_create_tasks.sql`, `11:30:52Z Bash "git checkout HEAD -- '…' && git status --short db/migrations/"`.

Script tests by independent subagents (direct runs with stdin payloads, scratch clones): Bash heuristic 116/116 spec cases,
PostToolUse check 24/24 (modify, delete, rename, `git rm`/`git mv`, symlink, mode change, several files, names with spaces,
non-ASCII and `'`; the printed revert command was run and the check returned 0 after it), revert allowance 151/151
(chaining, newlines, other revisions, `..`, `.*`, quote tricks are blocked).

## Known limits

- The Bash heuristic is a pattern match, not a shell parser: a write that does not mention `migrations` (a script, a glob
  like `db/migr*`) or uses a tool it does not know passes `PreToolUse`. Layer 5 catches those.
- `PostToolUse` detects after the command ran; it cannot undo. The file stays changed until the agent or a human runs the revert.
- A background job (`… &`, `nohup`) can change or commit a migration after the post-check of its `Bash` call has run;
  the next call's baseline already includes that commit. Hooks cannot see work that outlives the call; the reviewer
  check below catches it in the PR.
- Commits are checked only within one agent `Bash` call (HEAD before → after on the same named branch); commits made
  outside the agent, a branch switch or a detached HEAD are not. Reviewers run the PR check in
  `docs/ai/team-agreement.md` (section 1): the branch must contain the fetched `<base>/main`
  (`git merge-base --is-ancestor`), then `git diff --name-status --no-renames <base>/main HEAD -- db/migrations` shows
  only `A` lines and `--summary` no `mode 120000`. Requiring an up-to-date branch makes the target tip and the merge
  base the same commit, so an edit or deletion of any target migration shows as `M`/`D`, including one the target
  added after the branch diverged.
- False positives: `cat > db/migrations/003_x.sql <<EOF`, read commands with unquoted write words (`grep -v install …`)
  and read-only copies out of the folder (`cp db/migrations/001_create_tasks.sql /tmp/copy.sql`,
  `cat db/migrations/001_create_tasks.sql > /tmp/copy.sql`) are blocked; new migrations are created with the `Write`
  tool, and a migration is read with the `Read` tool or `cat` without a redirect.
- Deny rules in `.claude/settings.json` match flags and `.env` as separate words (`git push -f`, ` .env`, `/.env`),
  so `git push --follow-tags`, a branch `…-fix` and `process.env` are not denied. Combined flags they miss
  (`git push -uf`, `rm -vfr`) are not denied either; `git push` still hits the `ask` rule, `rm` falls back to the
  current permission mode.
- If a committed migration is a symlink to another file, an `Edit`/`Write` addressed directly to that target is blocked
  (the hook compares the target with the real path of every committed entry). A **shell** write to that target is not
  caught: the command need not mention `migrations`, and `git diff` sees the symlink unchanged. Restriction instead:
  migrations are plain files; reviewers reject a PR that adds a symlink under `db/migrations/` (the PR diff shows mode `120000`).
- Letter case: paths are resolved with `fs.realpathSync.native`, so on a case-insensitive file system (macOS default)
  `DB/Migrations/001_CREATE_TASKS.SQL` is the committed `001` and is blocked (41/41 subagent cases: other case in folder,
  name and extension, absolute, `..`, symlink alias; new migrations in any case allowed). Not tested on a case-sensitive FS.
