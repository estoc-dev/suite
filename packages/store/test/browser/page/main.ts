import type { Put, Reply } from "./calls.ts";

// why: Vite bundles the worker it finds at an address that is made this way.
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

declare global {
  /** must: call this again on a page only once the call before it has settled. */
  var putAndReadHeldTexts: (puts: readonly Put[]) => Promise<readonly (readonly string[])[]>;
}

globalThis.putAndReadHeldTexts = (puts) =>
  new Promise((resolve, reject) => {
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<Reply>) =>
        "error" in data ? reject(new Error(data.error)) : resolve(data.heldTextsOfEach),
      { once: true },
    );
    worker.postMessage(puts);
  });
