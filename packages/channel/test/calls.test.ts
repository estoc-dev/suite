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
    const pause = Promise.withResolvers<void>();
    answerCalls(far, [
      halfAnswer,
      answerTo(pauseCall, async () => {
        await pause.promise;
        return {};
      }),
    ]);
    const caller = new Caller(near);
    const earlier = caller.call(pauseCall, {});
    expect(await caller.call(halfCall, { of: 4 })).toEqual({ half: 2 });
    pause.resolve();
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

  it("closes a channel that brings what is not a reply, and fails the calls that wait", async () => {
    const [near, far] = channelEnds();
    const isFarClosed = new Promise<void>((resolve) => far.receive(() => far.send(Uint8Array.of(1)), resolve));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { of: 4 })).rejects.toThrow("the channel closed before the reply");
    await isFarClosed;
    await expect(caller.call(halfCall, { of: 4 })).rejects.toThrow("the channel is closed");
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

  it.each([
    ["its own end", 0],
    ["the far end", 1],
  ])("is told of the close once %s of the channel closes, and not before", async (_, closing) => {
    const ends = channelEnds();
    const caller = new Caller(ends[0]);
    let isTold = false;
    void caller.isToldOfClose.then(() => {
      isTold = true;
    });
    await setImmediate();
    expect(isTold).toBe(false);
    ends[closing]?.close();
    await caller.isToldOfClose;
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
    const farClose = Promise.withResolvers<void>();
    const notedFar: Channel = {
      ...far,
      receive: (onMessage, onClose) =>
        far.receive(onMessage, () => {
          onClose();
          farClose.resolve();
        }),
    };
    const start = Promise.withResolvers<void>();
    const pause = Promise.withResolvers<void>();
    const events: string[] = [];
    const isDone = answerCalls(notedFar, [
      answerTo(pauseCall, async () => {
        start.resolve();
        await pause.promise;
        events.push("the call is done with");
        return {};
      }),
    ]).then(() => events.push("the answers are done"));
    new Caller(near).call(pauseCall, {}).catch(() => {});
    await start.promise;
    near.close();
    await farClose.promise;
    await setImmediate();
    expect(events).toEqual([]);
    pause.resolve();
    await isDone;
    expect(events).toEqual(["the call is done with", "the answers are done"]);
  });

  it("is done only once a call whose answer closed the channel is done with, which fails the call", async () => {
    const [near, far] = channelEnds();
    const pause = Promise.withResolvers<void>();
    const events: string[] = [];
    const isDone = answerCalls(far, [
      answerTo(pauseCall, async () => {
        far.close();
        await pause.promise;
        events.push("the call is done with");
        return {};
      }),
    ]).then(() => events.push("the answers are done"));
    await expect(new Caller(near).call(pauseCall, {})).rejects.toThrow("the channel closed before the reply");
    await setImmediate();
    expect(events).toEqual([]);
    pause.resolve();
    await isDone;
    expect(events).toEqual(["the call is done with", "the answers are done"]);
  });

  it("starts no answer to a call that still waited on the channel when its end closed", async () => {
    const [near, far] = channelEnds();
    const start = Promise.withResolvers<void>();
    let startedAnswerCount = 0;
    const isDone = answerCalls(far, [
      answerTo(pauseCall, async () => {
        startedAnswerCount += 1;
        start.resolve();
        return {};
      }),
    ]);
    const caller = new Caller(near);
    const calls = Promise.allSettled([caller.call(pauseCall, {}), caller.call(pauseCall, {})]);
    await start.promise;
    far.close();
    await isDone;
    await calls;
    await setImmediate();
    expect(startedAnswerCount).toBe(1);
  });

  it("answers a call with a reason that holds half of a surrogate pair, and the calls after it", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, async ({ of }) => {
        if (of === 0) throw new Error("no half of \ud83d");
        return { half: of / 2 };
      }),
    ]);
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { of: 0 })).rejects.toThrow(new Error("no half of \ufffd"));
    expect(await caller.call(halfCall, { of: 4 })).toEqual({ half: 2 });
  });
});

describe("answerTo", () => {
  it("takes no answer that leaves out part of the result of its call, which the compiler checks", () => {
    answerTo(halfCall, async ({ of }) => ({ half: of / 2 }));
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, async () => ({}));
    const answerWithoutHalf = async () => ({});
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, answerWithoutHalf);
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
