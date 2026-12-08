import type { Attachment, Call, Put, PutBeside, Reply } from "./calls.ts";

// why: Vite bundles the worker it finds at an address that is made this way.
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

type TextsOfEach = readonly (readonly string[])[];

declare global {
  /** must: call any of these again on a page only once the call before it has settled. */
  var putAndReadHeldTexts: (puts: readonly Put[]) => Promise<TextsOfEach>;
  var putAndReadTextsBeside: (putBeside: PutBeside) => Promise<TextsOfEach>;
  var attachAcross: (attachment: Attachment) => Promise<void>;
}

const textsOfEachFor = (call: Call) =>
  new Promise<TextsOfEach>((resolve, reject) => {
    worker.addEventListener(
      "message",
      ({ data }: MessageEvent<Reply>) => ("error" in data ? reject(new Error(data.error)) : resolve(data.textsOfEach)),
      { once: true },
    );
    worker.postMessage(call);
  });

globalThis.putAndReadHeldTexts = (puts) => textsOfEachFor({ puts });
globalThis.putAndReadTextsBeside = (putBeside) => textsOfEachFor({ putBeside });
globalThis.attachAcross = async (attachment) => {
  await textsOfEachFor({ attachment });
};
