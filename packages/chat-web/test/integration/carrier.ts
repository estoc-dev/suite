import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "vitest";

// why: not from `import.meta.url`, which a test file that runs with a DOM has as an address that is not of a file.
const main = join(import.meta.dirname, "../../../carrier/src/main.ts");

export interface RunningCarrier {
  readonly origin: string;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * why: `main.ts` in a process of its own, as the server of `@estoc/websocket` loads the build of `ws`
 * for Node, which a test file that runs with a DOM does not resolve.
 */
export async function startCarrier(): Promise<RunningCarrier> {
  const folder = await mkdtemp(join(tmpdir(), "chat-web-carrier-"));
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert(typeof address === "object" && address !== null);
  const { port } = address;
  probe.close();
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    CARRIER_ORIGIN: origin,
    CARRIER_DATABASE: join(folder, "carrier.db"),
    CARRIER_PORT: String(port),
  };
  async function run() {
    const child = spawn(process.execPath, [main], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise<void>((resolve, reject) => {
      child.stdout.once("data", () => resolve());
      child.once("exit", (code) => reject(new Error(`main.ts exited with ${code}`)));
    });
    child.stdout.resume();
    return child;
  }
  let child = await run();
  async function pause(): Promise<void> {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    await once(child, "exit");
  }
  return {
    origin,
    pause,
    async resume() {
      child = await run();
    },
    async stop() {
      await pause();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
