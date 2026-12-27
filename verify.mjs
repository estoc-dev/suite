import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

const steps = [["exec", "biome", "ci"], ["typecheck"], ["test:all"]];

const readGit = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

const readCleanCommit = () => {
  if (readGit("status", "--porcelain") !== "") {
    console.error("The working tree has changes that are not committed, so no commit names what would be tested.");
    process.exit(1);
  }
  return readGit("rev-parse", "HEAD");
};

const mainCheckout = path.dirname(readGit("rev-parse", "--path-format=absolute", "--git-common-dir"));
const log = path.join(mainCheckout, "runs.log");
const commit = readCleanCommit();

const lines = existsSync(log) ? readFileSync(log, "utf8").split("\n") : [];
const passed = lines.find((line) => line.includes(` ${commit} pass `));
if (passed !== undefined) {
  console.log(passed);
  process.exit(0);
}

const startedAt = Date.now();
const isPassing = steps.every((args) => spawnSync("pnpm", args, { stdio: "inherit" }).status === 0);

if (readCleanCommit() !== commit) {
  console.error("HEAD moved during the run, so the result is not recorded.");
  process.exit(1);
}

const seconds = Math.round((Date.now() - startedAt) / 1000);
const line = `${new Date().toISOString()} ${commit} ${isPassing ? "pass" : "fail"} ${seconds}s`;
appendFileSync(log, `${line}\n`);
console.log(line);
process.exitCode = isPassing ? 0 : 1;
