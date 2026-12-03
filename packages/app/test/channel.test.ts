import { describe, expect, it } from "vitest";
import { Client, portChannel, Runtime, workerChannel } from "../src/index.ts";
import { appListing, note, storeOfNote } from "./fixtures.ts";

function workerServing(serve: (port: MessagePort) => void) {
  return Object.assign(new EventTarget(), { postMessage: (port: MessagePort) => serve(port) });
}

describe("the channel to a worker", () => {
  it("carries the calls of a client to the runtime that the worker serves the port to", async () => {
    const store = await storeOfNote();
    const worker = workerServing((port) => new Runtime(store, appListing()).serve(portChannel(port)));
    const channel = workerChannel(worker);
    expect(await new Client(channel).get(note.link)).toEqual(note.bytes);
    channel.close();
  });

  it("closes once the worker gives an error", async () => {
    const worker = workerServing(() => {});
    const channel = workerChannel(worker);
    const isClosed = new Promise<void>((resolve) => channel.receive(() => {}, resolve));
    worker.dispatchEvent(new Event("error"));
    await isClosed;
  });
});
