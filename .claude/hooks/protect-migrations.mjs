// owner: @e5d3e1 · why: applied migrations are immutable; editing one silently diverges existing DBs from fresh ones · review-by: 2027-02-24
// PreToolUse hook: blocks Edit/Write/MultiEdit on an APPLIED db/migrations/*.sql file (exit 2),
// and Bash commands that look like writes to db/migrations/.
// "Applied" = committed in HEAD. A new migration (not yet committed) can be created and fixed.
// Paths are canonicalized (realpath), so a symlink alias cannot bypass the check.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WATCHED_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

let raw = "";
for await (const chunk of process.stdin) raw += chunk;

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0); // not our payload; never block on parse errors
}

// Log (best-effort), explain on stderr, exit 2 = block the tool call.
function block(what, message) {
  try {
    const logRoot = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    fs.appendFileSync(path.join(logRoot, ".claude/hooks/block.log"), `${new Date().toISOString()} ${payload.tool_name} ${what}\n`);
  } catch {
    // logging is best-effort
  }
  console.error(message);
  process.exit(2);
}

// The one shell write we allow: `git [-C <project root>] checkout HEAD -- <paths in db/migrations>` as the whole command.
// It restores committed content (the revert that check-migrations-diff.mjs asks for), so it cannot change a migration.
// `-C` must name the project root itself, so paths resolve from the root whatever the shell's current directory is.
// The -C value and the paths are plain (no shell syntax), double-quoted, or single-quoted the way
// check-migrations-diff.mjs prints them: '...' pieces joined by \' for an apostrophe ('/tmp/O'\''Brien',
// 'db/migrations/003_o'\''k.sql'); they are decoded before the checks.
// No shell metacharacters, no newlines (a second command), no other revision than HEAD,
// no `..`, and no name starting with `.` (bash expands `db/migrations/.*` to `db/migrations/..`).
const decodeSingleQuoted = (s) => s.replace(/'([^']*)'|\\'/g, (_, piece) => piece ?? "'");
function isRevertToHead(cmd) {
  const m =
    /^[ \t]*git(?:[ \t]+-C[ \t]+((?:'[^'\n]*'|\\')+|[^\s'"$`\\;&|<>(){}*?~]+))?[ \t]+checkout[ \t]+HEAD[ \t]+--((?:[ \t]+(?:(?:'[^'\n]*'|\\')+|"[^"$`\\\n]*"|[^\s'"]+))+)\s*$/.exec(
      cmd,
    );
  if (!m) return false;
  if (m[1] !== undefined) {
    const dir = /^['\\]/.test(m[1]) ? decodeSingleQuoted(m[1]) : m[1];
    if (!path.isAbsolute(dir) || canonical(dir) !== canonical(process.env.CLAUDE_PROJECT_DIR || process.cwd())) return false;
  }
  const args = m[2].match(/(?:'[^']*'|\\')+|"[^"]*"|[^\s'"]+/g);
  return args.every((a) => {
    const p = /^['\\]/.test(a) ? decodeSingleQuoted(a) : a.replace(/^"(.*)"$/, "$1");
    if (a === p && /[;&|<>$`\\(){}]/.test(p)) return false; // unquoted shell syntax
    return /^(\.\/)?db\/migrations\/[^/.][^/]*$/.test(p) && !p.includes("..");
  });
}

// Bash: heuristic on the command text. Blocks a command that mentions db/migrations AND looks like a write
// (redirect, in-place edit, tee, mv/cp/rm, ...). Reads (ls, cat, grep, git diff) pass.
// Parsing cannot be complete; the PostToolUse check (check-migrations-diff.mjs) catches what this misses.
if (payload?.tool_name === "Bash") {
  const cmd = payload?.tool_input?.command;
  if (typeof cmd !== "string" || !/migrations/i.test(cmd)) process.exit(0);
  if (isRevertToHead(cmd)) process.exit(0);
  // Quoted text is usually data (grep '->'), not shell syntax, so drop it -- unless the shell will run it:
  // a nested shell outside quotes (bash -c "...", eval) or a command substitution ($(...), `...`).
  const unescaped = cmd.replace(/\\['"]/g, "_"); // \' and \" are literal characters, not quotes
  const unquoted = unescaped.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
  const runsQuoted = /\b(sh|bash|zsh|eval)\b/.test(unquoted) || /\$\(|`/.test(cmd);
  const stripped = (runsQuoted ? cmd : unquoted)
    .replace(/\d*>>?\s*\/dev\/null/g, "") // harmless redirects
    .replace(/\d*>&\d/g, "");
  const WRITE = [
    />/, // > and >> redirects
    /\b(sed|perl|ruby)\b[^|;&]*\s(-[a-zA-Z]*i|--in-place)/, // in-place edit: sed -i, perl -pi, sed --in-place
    /\bfind\b[^|;&]*\s-(delete|exec|execdir|ok)\b/,
    /\b(tee|sponge|mv|cp|rm|truncate|dd|ln|install|touch|chmod)\b/i, // /i: a case-insensitive FS may resolve `Rm` to rm
    // also after git -C/-c options; update-index: --skip-worktree/--assume-unchanged hide changes from git diff
    /\bgit\b[^|;&]*\s(apply|mv|rm|restore|checkout|stash|clean|reset|update-index)\b/,
  ];
  if (WRITE.some((re) => re.test(stripped))) {
    block(
      JSON.stringify(cmd.slice(0, 200)),
      "BLOCKED: this shell command looks like it writes to db/migrations/. Applied migrations are immutable " +
        "and shell writes there are not allowed. To add a migration, create db/migrations/NNN_<name>.sql with the " +
        "Write tool (see the add-migration skill); to inspect files, use Read or a read-only command.",
    );
  }
  process.exit(0);
}

const filePath = payload?.tool_input?.file_path;
if (!WATCHED_TOOLS.has(payload?.tool_name) || typeof filePath !== "string") process.exit(0);

// Resolve symlinks; for a file that does not exist yet, resolve its parent directory.
// .native returns the on-disk letter case, so on a case-insensitive FS (macOS default)
// `DB/Migrations/001_CREATE_TASKS.SQL` resolves to `db/migrations/001_create_tasks.sql`.
function canonical(p) {
  try {
    return fs.realpathSync.native(p);
  } catch {
    try {
      return path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p));
    } catch {
      return p;
    }
  }
}

// true if the file is committed in HEAD, false if not, null if git cannot answer.
function isCommitted(rel) {
  try {
    const out = execFileSync("git", ["ls-tree", "--name-only", "HEAD", "--", rel], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.trim() !== "";
  } catch {
    return null;
  }
}

const root = canonical(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const migDir = canonical(path.join(root, "db/migrations"));
const requested = path.resolve(root, filePath);
const abs = canonical(requested);
// Real location relative to root; differs from rel when db/migrations is a symlink inside the repo.
const realRel = path.relative(root, abs).split(path.sep).join("/");
const realInRepo = !realRel.startsWith("../") && !path.isAbsolute(realRel);

// A migration can be reached two ways; check both:
// - the requested entry sits in db/migrations (it may be a symlink to a file elsewhere);
// - the real file sits in db/migrations (the requested path may be an alias of it).
const names = [];
if (canonical(path.dirname(requested)) === migDir) names.push(path.basename(requested));
if (path.dirname(abs) === migDir) names.push(path.basename(abs));

// lstat: a committed symlink entry counts as existing even if its target is missing.
const entryExists = (() => {
  try {
    fs.lstatSync(requested);
    return true;
  } catch {
    return false;
  }
})();

// A committed entry is protected even if it is missing from the working tree (a Write would recreate it with
// other content). If git cannot answer, fail closed only for a file that exists, so a new migration stays allowed.
const exists = entryExists || fs.existsSync(abs);
// On a case-insensitive FS (core.ignorecase) canonical() cannot restore the on-disk case of a missing file, and
// `git ls-tree` matches case-sensitively, so `001_A.sql` would pass for a deleted `001_a.sql`; git would then
// record the write as a change to 001_a.sql. Compare with the committed entries case-insensitively there.
let committedLower;
function committedIgnoringCase(r) {
  if (committedLower === undefined) {
    try {
      const opts = { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
      const ignoreCase = execFileSync("git", ["config", "--bool", "core.ignorecase"], opts).trim() === "true";
      committedLower = ignoreCase
        ? execFileSync("git", ["ls-tree", "-z", "--name-only", "HEAD", "--", "db/migrations/"], opts)
            .split("\0")
            .filter(Boolean)
            .map((e) => e.toLowerCase())
        : [];
    } catch {
      committedLower = []; // core.ignorecase unset (case-sensitive FS) or no git: the exact check decides
    }
  }
  return committedLower.includes(r.toLowerCase());
}
const applied = (r) => {
  const answers = [isCommitted(r), realInRepo ? isCommitted(realRel) : false];
  return answers.includes(true) || committedIgnoringCase(r) || (exists && answers.includes(null));
};
const rel = names
  .filter((n) => n.toLowerCase().endsWith(".sql"))
  .map((n) => `db/migrations/${n}`) // repo path used for git and messages
  .find(applied);

if (rel) {
  block(
    rel,
    `BLOCKED: ${rel} is an applied migration and must not be edited. ` +
      `Add a new migration instead, e.g. db/migrations/NNN_<name>.sql (see AGENTS.md hard rules).`,
  );
}

// A committed migration entry may be a symlink to a file anywhere (lib/db.ts follows it). Block an edit
// addressed directly to that target: compare the real target with the real path of every committed entry.
// Only files that exist can be a target, so a new file never reaches git here.
if (fs.existsSync(abs)) {
  let committed = [];
  try {
    committed = execFileSync("git", ["ls-tree", "-z", "--name-only", "HEAD", "--", "db/migrations/"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter((r) => r.endsWith(".sql"));
  } catch {
    // no git / no HEAD: the checks above already decided
  }
  const target = committed.find((r) => {
    const entry = path.join(root, r);
    try {
      return fs.lstatSync(entry).isSymbolicLink() && canonical(entry) === abs;
    } catch {
      return false;
    }
  });
  if (target) {
    block(
      `${realRel} (target of ${target})`,
      `BLOCKED: ${realRel} is the target of the applied migration ${target} (a symlink) and must not be edited. ` +
        `Add a new migration instead, e.g. db/migrations/NNN_<name>.sql (see AGENTS.md hard rules).`,
    );
  }
}

process.exit(0);
