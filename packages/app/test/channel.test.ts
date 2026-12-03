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

  it("closes once the worker gives an error, which fails the calls made before", async () => {
    const worker = workerServing(() => {});
    const reply = new Client(workerChannel(worker)).lists();
    worker.dispatchEvent(new Event("error"));
    await expect(reply).rejects.toThrow("the channel closed before the reply");
  });

  it("tells a client that is made after the worker gave an error that it is closed", async () => {
    const worker = workerServing(() => {});
    const channel = workerChannel(worker);
    worker.dispatchEvent(new Event("error"));
    await expect(new Client(channel).lists()).rejects.toThrow("the channel is closed");
  });
});
