import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { openTestMailbox } from "../src/smoke.ts";
import { makeTemporaryPath } from "./fixtures.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const smoke = fileURLToPath(new URL("../src/smoke.ts", import.meta.url));

async function run(script: string, args: readonly string[]) {
  const child = spawn(process.execPath, [script, ...args]);
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(child, "exit");
  return { code, stdout, stderr };
}

async function settingsAtFreePort() {
  const database = await makeTemporaryPath();
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert(typeof address === "object" && address !== null);
  const { port } = address;
  probe.close();
  return {
    CARRIER_ORIGIN: `http://127.0.0.1:${port}`,
    CARRIER_DATABASE: database,
    CARRIER_PORT: String(port),
  };
}

async function start(settings: Readonly<Record<string, string>>, workingDirectory?: string) {
  const child = spawn(process.execPath, [main], {
    env: { ...process.env, ...settings },
    cwd: workingDirectory,
    stdio: ["ignore", "pipe", "inherit"],
  });
  onTestFinished(() => void child.kill());
  const line = await new Promise<string>((resolve, reject) => {
    child.stdout.setEncoding("utf8").once("data", resolve);
    child.once("exit", (code) => reject(new Error(`main.ts exited with ${code}`)));
  });
  child.stdout.resume();
  return {
    line,
    async stop() {
      child.kill("SIGTERM");
      const [code] = await once(child, "exit");
      return code;
    },
  };
}

describe("main.ts", { timeout: 20_000 }, () => {
  it("serves the carrier that the environment sets up, which passes the smoke test", async () => {
    const settings = await settingsAtFreePort();
    const carrier = await start(settings);
    expect(await run(smoke, [settings.CARRIER_ORIGIN])).toMatchObject({ code: 0, stderr: "" });
    expect(await carrier.stop()).toBe(0);
  });

  it("keeps what waits at a mailbox when started again", async () => {
    const settings = await settingsAtFreePort();
    const first = await start(settings);
    const mailbox = await openTestMailbox(settings.CARRIER_ORIGIN);
    expect((await fetch(mailbox.url, { method: "POST", body: new Uint8Array([1]) })).status).toBe(204);
    expect(await first.stop()).toBe(0);
    const second = await start(settings);
    await mailbox.takeUntil(new Uint8Array([1]));
    expect(await second.stop()).toBe(0);
  });

  it("keeps the mailboxes and nothing else in the one file that CARRIER_DATABASE names, where the name starts with `file:`", async () => {
    const settings = { ...(await settingsAtFreePort()), CARRIER_DATABASE: "file:carrier.db" };
    const folder = dirname(await makeTemporaryPath());
    const carrier = await start(settings, folder);
    const mailbox = await openTestMailbox(settings.CARRIER_ORIGIN);
    expect((await fetch(mailbox.url, { method: "POST", body: new Uint8Array([1]) })).status).toBe(204);
    expect(await carrier.stop()).toBe(0);
    expect(await readdir(folder)).toEqual([settings.CARRIER_DATABASE]);
    const database = new DatabaseSync(join(folder, settings.CARRIER_DATABASE), { readOnly: true });
    onTestFinished(() => database.close());
    const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
    expect(tables.map(({ name }) => name)).toEqual(["mailboxes", "messages"]);
    expect(database.prepare("SELECT count(*) AS count FROM messages").get()).toEqual({ count: 1 });
  });

  it("listens at the address that CARRIER_HOST names", async () => {
    const settings = await settingsAtFreePort();
    const carrier = await start({ ...settings, CARRIER_HOST: "::1" });
    expect(carrier.line).toContain(`is served at http://[::1]:${settings.CARRIER_PORT}`);
    expect(await carrier.stop()).toBe(0);
  });
});
