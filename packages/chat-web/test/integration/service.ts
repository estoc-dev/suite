import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "vitest";

// why: not from `import.meta.url`, which a test file that runs with a DOM has as an address that is not of a file.
const main = join(import.meta.dirname, "../../../mailbox-service/src/main.ts");

export interface RunningService {
  readonly origin: string;
  stop(): Promise<void>;
}

/**
 * why: `main.ts` in a process of its own, as the server of `@estoc/websocket` loads the build of `ws`
 * for Node, which a test file that runs with a DOM does not resolve.
 */
export async function startMailboxService(): Promise<RunningService> {
  const folder = await mkdtemp(join(tmpdir(), "chat-web-service-"));
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert(typeof address === "object" && address !== null);
  const { port } = address;
  probe.close();
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    MAILBOX_ORIGIN: origin,
    MAILBOX_DATABASE: join(folder, "service.db"),
    MAILBOX_PORT: String(port),
  };
  const [setupCode] = await once(spawn(process.execPath, [main, "setup"], { env, stdio: "ignore" }), "exit");
  if (setupCode !== 0) throw new Error(`main.ts setup exited with ${setupCode}`);
  const child = spawn(process.execPath, [main], { env, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("exit", (code) => reject(new Error(`main.ts exited with ${code}`)));
  });
  child.stdout.resume();
  return {
    origin,
    async stop() {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
        await once(child, "exit");
      }
      await rm(folder, { recursive: true, force: true });
    },
  };
}
