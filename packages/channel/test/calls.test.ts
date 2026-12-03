import { setImmediate } from "node:timers/promises";
import { decodeObject, encodeObject, type ValueMap } from "@estoc/object";
import { schema } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { callSchema, replySchema } from "../src/call.ts";
import { answerCalls, answerTo, Caller, type Channel, refuseCalls } from "../src/index.ts";
import { channelEnds, halfCall } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ of }) => ({ half: of / 2 }));

const pauseCall = {
  name: "pause",
  parameters: schema("Pause Parameters", {}),
  result: schema("Pause Result", {}),
};

function gate() {
  let open = () => {};
  const isOpen = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { isOpen, open };
}

describe("a caller", () => {
  it("is given what the far end answers its call with", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    expect(await new Caller(near).call(halfCall, { of: 4 })).toEqual({ half: 2 });
  });

  it("fails a call with the reason the far end gives", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, async () => {
        throw new Error("nothing is halved today");
      }),
    ]);
    await expect(new Caller(near).call(halfCall, { of: 4 })).rejects.toThrow("nothing is halved today");
  });

  it("is given a later reply while an earlier call still waits", async () => {
    const [near, far] = channelEnds();
    const pause = gate();
    answerCalls(far, [
      halfAnswer,
      answerTo(pauseCall, async () => {
        await pause.isOpen;
        return {};
      }),
    ]);
    const caller = new Caller(near);
    const earlier = caller.call(pauseCall, {});
    expect(await caller.call(halfCall, { of: 4 })).toEqual({ half: 2 });
    pause.open();
    expect(await earlier).toEqual({});
  });

  it("refuses a result that does not fit its call", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [answerTo({ ...halfCall, result: pauseCall.result }, async () => ({}))]);
    await expect(new Caller(near).call(halfCall, { of: 4 })).rejects.toThrow("#/half: left out");
  });

  it("refuses a reply that holds neither a result nor an error", async () => {
    const [near, far] = channelEnds();
    far.receive(
      (message) => far.send(encodeObject(replySchema, { id: decodeObject(message, callSchema).data.id }).bytes),
      () => {},
    );
    await expect(new Caller(near).call(halfCall, { of: 4 })).rejects.toThrow(
      "the reply holds neither a result nor an error",
    );
  });

  it.each([
    ["its own end", 0],
    ["the far end", 1],
  ])("fails the calls that wait when %s of the channel closes, and those made after", async (_, closing) => {
    const ends = channelEnds();
    const caller = new Caller(ends[0]);
    const call = caller.call(halfCall, { of: 4 });
    ends[closing]?.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
    await expect(caller.call(halfCall, { of: 4 })).rejects.toThrow("the channel is closed");
  });

  it("fails a call that cannot be written, and leaves nothing of it to fail when the channel closes", async () => {
    const [near, far] = channelEnds();
    const caller = new Caller(near);
    const unhandledRejections: unknown[] = [];
    const keep = (reason: unknown) => unhandledRejections.push(reason);
    process.on("unhandledRejection", keep);
    onTestFinished(() => void process.off("unhandledRejection", keep));
    await expect(caller.call(halfCall, { of: 0.5 })).rejects.toThrow("a number is an integer");
    const call = caller.call(halfCall, { of: 4 });
    far.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
    await setImmediate();
    expect(unhandledRejections).toEqual([]);
  });
});

describe("answerCalls", () => {
  async function replyTo(call: ValueMap) {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    return new Promise<ValueMap>((resolve) => {
      near.receive(
        (message) => resolve(decodeObject(message, replySchema).data),
        () => {},
      );
      near.send(encodeObject(callSchema, call).bytes);
    });
  }

  it.each([
    ["of a name it has no answer to", { id: 7, name: "nothing", parameters: {} }, "there is no call named nothing"],
    ["whose parameters are not a map", { id: 7, name: "half", parameters: 1 }, "the parameters of a call are a map"],
    ["whose parameters do not fit it", { id: 7, name: "half", parameters: {} }, "#/of: left out"],
    ["whose result cannot be written", { id: 7, name: "half", parameters: { of: 3 } }, "a number is an integer"],
  ])("answers a call %s with why it failed", async (_, call, reason) => {
    expect(await replyTo(call)).toEqual({ id: 7, error: expect.stringContaining(reason) });
  });

  it("answers a call with what its answer throws before giving a promise", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, () => {
        throw new Error("nothing is halved today");
      }),
    ]);
    await expect(new Caller(near).call(halfCall, { of: 4 })).rejects.toThrow("nothing is halved today");
  });

  it("closes a channel that brings what is not a call", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    const isClosed = new Promise<void>((resolve) => near.receive(() => {}, resolve));
    near.send(Uint8Array.of(1));
    await isClosed;
  });

  it("is done once the channel closes with no call left to answer", async () => {
    const [near, far] = channelEnds();
    const isDone = answerCalls(far, [halfAnswer]);
    expect(await new Caller(near).call(halfCall, { of: 4 })).toEqual({ half: 2 });
    near.close();
    await isDone;
  });

  it("is done only once a call that came before the channel closed is done with", async () => {
    const [near, far] = channelEnds();
    const farClose = gate();
    const notedFar: Channel = {
      ...far,
      receive: (onMessage, onClose) =>
        far.receive(onMessage, () => {
          onClose();
          farClose.open();
        }),
    };
    const start = gate();
    const pause = gate();
    const events: string[] = [];
    const isDone = answerCalls(notedFar, [
      answerTo(pauseCall, async () => {
        start.open();
        await pause.isOpen;
        events.push("the call is done with");
        return {};
      }),
    ]).then(() => events.push("the answers are done"));
    new Caller(near).call(pauseCall, {}).catch(() => {});
    await start.isOpen;
    near.close();
    await farClose.isOpen;
    await setImmediate();
    expect(events).toEqual([]);
    pause.open();
    await isDone;
    expect(events).toEqual(["the call is done with", "the answers are done"]);
  });
});

describe("refuseCalls", () => {
  it("fails each call with the reason they are refused for", async () => {
    const [near, far] = channelEnds();
    refuseCalls(far, new Error("the store is not open"));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { of: 4 })).rejects.toThrow("the store is not open");
    await expect(caller.call(halfCall, { of: 6 })).rejects.toThrow("the store is not open");
  });
});
