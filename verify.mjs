import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import path from "node:path";

const steps = [["install", "--frozen-lockfile"], ["exec", "biome", "ci"], ["typecheck"], ["test:all"]];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

if (git("status", "--porcelain") !== "") {
  console.error("The working tree has changes that are not committed, and only a commit is verified.");
  process.exit(1);
}

const commit = git("rev-parse", "HEAD");
const mainCheckout = path.dirname(git("rev-parse", "--path-format=absolute", "--git-common-dir"));
const log = path.join(mainCheckout, "runs.log");

const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
const passLine = lines.find((line) => line.includes(` ${commit} pass `));
if (passLine !== undefined) {
  console.log(passLine);
  process.exit(0);
}

const worktrees = path.join(mainCheckout, "..", "worktrees");
mkdirSync(worktrees, { recursive: true });
const checkout = mkdtempSync(path.join(worktrees, "verify-"));

const run = (args) =>
  new Promise((resolve, reject) => {
    // why: without CI, Vitest takes a test marked `only` and skips the others.
    const child = spawn("pnpm", args, { cwd: checkout, env: { ...process.env, CI: "true" }, stdio: "inherit" });
    child.once("error", reject);
    child.once("close", (exitCode) => resolve(exitCode === 0));
  });

let isInterrupted = false;
process.on("SIGINT", () => {
  isInterrupted = true;
});

const startedAt = Date.now();
let isPassing = true;
try {
  git("worktree", "add", "--quiet", "--detach", checkout, commit);
  for (const step of steps) {
    isPassing = await run(step);
    if (!isPassing || isInterrupted) break;
  }
} finally {
  git("worktree", "remove", "--force", checkout);
}

if (isInterrupted) process.exit(130);

const seconds = Math.round((Date.now() - startedAt) / 1000);
const line = `${new Date().toISOString()} ${commit} ${isPassing ? "pass" : "fail"} ${seconds}s`;
appendFileSync(log, `${line}\n`);
console.log(line);
process.exitCode = isPassing ? 0 : 1;
