import type { Call, Put, PutBeside, Reply } from "./calls.ts";

// why: Vite bundles the worker it finds at an address that is made this way.
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

declare global {
  /** must: call this again on a page only once the call before it has settled. */
  var putAndReadHeldTexts: (puts: readonly Put[]) => Promise<readonly (readonly string[])[]>;
  /**
   * - must: call this on a page only once a call before it has settled.
   * - must: load the page again before calling this on it a second time, as the worker attaches the
   *   database under one name.
   */
  var putAndReadTextsBeside: (putBeside: PutBeside) => Promise<readonly string[]>;
}

const textsOfEachFor = (call: Call) =>
  new Promise<readonly (readonly string[])[]>((resolve, reject) => {
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<Reply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data.textsOfEach)),
      { once: true },
    );
    worker.postMessage(call);
  });

globalThis.putAndReadHeldTexts = (puts) => textsOfEachFor({ puts });
globalThis.putAndReadTextsBeside = async (putBeside) => (await textsOfEachFor({ putBeside })).flat();
