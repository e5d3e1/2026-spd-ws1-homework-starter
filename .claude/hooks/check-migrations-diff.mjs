// owner: @e5d3e1 · why: the Bash heuristic in protect-migrations.mjs cannot parse every shell write; this checks the result instead · review-by: 2027-02-24
// Bash hook, two modes:
// - `--baseline` (PreToolUse): record HEAD and the current branch before the command runs; never blocks.
// - default (PostToolUse / PostToolUseFailure): after the command ran, check db/migrations two ways:
//   1. working tree + index vs HEAD: a committed migration now modified, deleted, renamed or retyped
//      -> exit 2 with a revert instruction;
//   2. if the command moved HEAD on the same branch (commit, amend, reset, rebase): the baseline -> HEAD diff
//      changed a committed migration -> exit 2, stop and tell the user (history is theirs to fix).
//   A branch switch or a detached HEAD is not checked: another branch may lack this branch's new migrations.
//   skip-worktree/assume-unchanged flags on migrations (they hide changes from git diff) are cleared and reported.
//   Only *.sql files count, like lib/db.ts.
// New files (added or untracked) are allowed. The tool already ran: this detects, it cannot prevent.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();

let payload = {};
try {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  payload = JSON.parse(raw);
} catch {
  // no payload: run without a baseline (check 1 only)
}

const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const tryGit = (...args) => {
  try {
    return git(...args).trim();
  } catch {
    return "";
  }
};
const safeId = (s) => String(s ?? "").replace(/[^A-Za-z0-9_-]/g, "_");
const baselineFile = payload.tool_use_id
  ? path.join(os.tmpdir(), `claude-migrations-${safeId(payload.session_id)}-${safeId(payload.tool_use_id)}.json`)
  : null;

if (process.argv[2] === "--baseline") {
  const head = tryGit("rev-parse", "--verify", "HEAD");
  if (baselineFile && head) {
    try {
      fs.writeFileSync(baselineFile, JSON.stringify({ head, branch: tryGit("symbolic-ref", "-q", "HEAD") }));
    } catch {
      // best-effort: without a baseline only check 1 runs
    }
  }
  process.exit(0);
}

let baseline = null;
if (baselineFile) {
  try {
    baseline = JSON.parse(fs.readFileSync(baselineFile, "utf8"));
    fs.rmSync(baselineFile, { force: true });
  } catch {
    // no baseline recorded
  }
}

// Only *.sql files are migrations (lib/db.ts applies only those), the same scope as the Edit/Write check.
const isMigration = (file) => file.endsWith(".sql");

// --no-renames so a rename shows as D (+ A). -z: NUL-separated "status\0path\0", paths unquoted.
// Returns [status, path] for every change to a migration except A (a new migration is allowed).
function nonAdded(...revs) {
  const parts = git("diff", "--name-status", "--no-renames", "-z", ...revs, "--", "db/migrations")
    .split("\0")
    .filter(Boolean);
  const changed = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (parts[i] !== "A" && isMigration(parts[i + 1])) changed.push([parts[i], parts[i + 1]]);
  }
  return changed;
}

// skip-worktree / assume-unchanged hide a working-tree change from `git diff`. `ls-files -v` tags such entries
// with S (skip-worktree) or a lowercase letter (assume-unchanged). Clear the flags (index metadata only, the file
// content is untouched) so the diff below sees the real state, and report them.
let hidden = [];
try {
  hidden = git("ls-files", "-v", "-z", "--", "db/migrations")
    .split("\0")
    .filter((e) => /^(S|[a-z]) /.test(e))
    .map((e) => e.slice(2))
    .filter(isMigration);
  if (hidden.length) {
    // two calls: in one update-index call only one of these mark options takes effect (checked on git 2.54)
    git("update-index", "--no-skip-worktree", "--", ...hidden);
    git("update-index", "--no-assume-unchanged", "--", ...hidden);
  }
} catch {
  // no git: the diff below exits 0
}

let changed;
try {
  changed = nonAdded("HEAD"); // index and working tree vs HEAD
} catch {
  process.exit(0); // no git / no HEAD: nothing to compare against
}

const head = tryGit("rev-parse", "--verify", "HEAD");
let committed = [];
// Same named branch only: a detached HEAD (bisect, inspecting an old commit, rebase steps) has no branch to compare.
if (
  baseline?.head &&
  baseline.branch &&
  head &&
  baseline.head !== head &&
  baseline.branch === tryGit("symbolic-ref", "-q", "HEAD")
) {
  try {
    committed = nonAdded(baseline.head, head);
  } catch {
    // baseline commit gone (gc): only check 1
  }
}

if (hidden.length === 0 && changed.length === 0 && committed.length === 0) process.exit(0);

const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
const list = (items) => items.map(([status, file]) => `${status} ${file}`).join(", ");
try {
  const what = [
    hidden.length && `hidden-flag ${hidden.join(", ")}`,
    changed.length && `worktree ${list(changed)}`,
    committed.length && `HEAD ${list(committed)}`,
  ];
  fs.appendFileSync(
    path.join(root, ".claude/hooks/block.log"),
    `${new Date().toISOString()} ${payload.hook_event_name ?? "PostToolUse"}:Bash ${what.filter(Boolean).join("; ")}\n`,
  );
} catch {
  // logging is best-effort
}
const messages = [];
if (hidden.length) {
  messages.push(
    `BLOCKED: a shell command set skip-worktree/assume-unchanged on migrations (${hidden.join(", ")}), which hides ` +
      `changes from git. The hook cleared these flags. Do not set them on db/migrations again.`,
  );
}
if (changed.length) {
  messages.push(
    `BLOCKED: applied migrations were changed by a shell command (${list(changed)}). Applied migrations are immutable. ` +
      `Revert now by running exactly this as a separate command, with nothing chained (&&, ;, |): ` +
      `git -C ${shellQuote(root)} checkout HEAD -- ${changed.map(([, f]) => shellQuote(f)).join(" ")} — then put the schema change in a new db/migrations/NNN_<name>.sql (see the add-migration skill).`,
  );
}
if (committed.length) {
  messages.push(
    `BLOCKED: the shell command moved HEAD (${baseline.head.slice(0, 7)} -> ${head.slice(0, 7)}, e.g. commit, amend or reset) ` +
      `and that changed applied migrations in the commit history (${list(committed)}). Applied migrations are immutable. ` +
      `Do not rewrite history or run more git commands to fix it yourself: stop and tell the user which commit changed which file.`,
  );
}
console.error(messages.join("\n"));
process.exit(2);
