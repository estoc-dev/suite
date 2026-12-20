import { setImmediate } from "node:timers/promises";
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  Blob,
  DataObject,
  type DataOf,
  encodeObject,
  LinkValue,
  ObjectValue,
  objectFormat,
  readBlob,
  readObject,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { callSchema, replySchema } from "../src/call.ts";
import { answerCalls, answerTo, attachObject, Caller, type Channel, refuseCalls } from "../src/index.ts";
import { halfCall } from "./call-kinds.ts";
import { channelEnds } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ dividend }) => ({ half: dividend / 2 }));

const pauseCall = {
  parameters: schema("Pause Parameters", {}),
  result: schema("Pause Result", {}),
};

const reversalCall = {
  parameters: schema("Reversal Parameters", { blob: link() }),
  result: schema("Reversal Result", { reversedBlob: link() }),
};

const reverseBlob = ({ bytes }: Blob) => new Blob(bytes.toReversed());

const reversalAnswer = answerTo(reversalCall, async ({ blob }, { attachments, attach }) => {
  const reversedBlob = reverseBlob(await readBlob(attachments, blob.link));
  return { reversedBlob: attach(reversedBlob.link, [reversedBlob]) };
});

function encodeMessage<F extends SchemaObject>(schema: F, data: NoInfer<DataOf<F>>, attachments: Iterable<Blob> = []) {
  const object = encodeObject(schema, data);
  return encodeBundle(object.link, [object, ...attachments]);
}

describe("a caller", () => {
  it("is given what the far end answers its call with", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    expect((await new Caller(near).call(halfCall, () => ({ dividend: 4 }))).result).toEqual({ half: 2 });
  });

  it("fails a call with the reason the far end gives", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, async () => {
        throw new Error("nothing is halved today");
      }),
    ]);
    await expect(new Caller(near).call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("nothing is halved today");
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
    const earlier = caller.call(pauseCall, () => ({}));
    expect((await caller.call(halfCall, () => ({ dividend: 4 }))).result).toEqual({ half: 2 });
    pause.resolve();
    expect((await earlier).result).toEqual({});
  });

  it("gives the far end what it attached to a call, and is given with the result what that attached to it", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [reversalAnswer]);
    const blob = new Blob(Uint8Array.of(1, 2, 3));
    const { result, attachments } = await new Caller(near).call(reversalCall, (attach) => ({
      blob: attach(blob.link, [blob]),
    }));
    expect(await attachments.get(result.reversedBlob.link)).toEqual(new Blob(Uint8Array.of(3, 2, 1)));
  });

  it("gives the far end none of a blob that it links to and does not attach", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(reversalCall, async ({ blob }, { attachments }) => {
        expect(await attachments.get(blob.link)).toBeUndefined();
        return { reversedBlob: blob };
      }),
    ]);
    const blob = new LinkValue(new Blob(Uint8Array.of(1, 2, 3)).link);
    const { result, attachments } = await new Caller(near).call(reversalCall, () => ({ blob }));
    expect(result.reversedBlob).toEqual(blob);
    expect(await attachments.get(blob.link)).toBeUndefined();
  });

  it("fails a call that attaches blobs for a link to none of them", async () => {
    const [near] = channelEnds();
    const absent = new Blob(Uint8Array.of(1)).link;
    await expect(
      new Caller(near).call(reversalCall, (attach) => ({ blob: attach(absent, [new Blob(Uint8Array.of(2))]) })),
    ).rejects.toThrow(`the blobs attached for ${absent} do not hold it`);
  });

  it("attaches more blobs at once than a function takes arguments", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [reversalAnswer]);
    const blobs = Array.from(
      { length: 150_000 },
      (_, index) => new Blob(Uint8Array.of(index >> 16, (index >> 8) & 0xff, index & 0xff)),
    );
    const last = blobs.at(-1);
    assert.exists(last);
    const { result, attachments } = await new Caller(near).call(reversalCall, (attach) => ({
      blob: attach(last.link, blobs),
    }));
    expect(await attachments.get(result.reversedBlob.link)).toEqual(reverseBlob(last));
  });

  const halfResult = encodeObject(halfCall.result, { half: 2 });
  const pauseResult = encodeObject(pauseCall.result, {});

  it.each<[string, { result?: LinkValue<unknown> }, Blob[], string]>([
    ["neither a result nor an error", {}, [], "the reply holds neither a result nor an error"],
    [
      "a link to a result that is not attached",
      { result: new LinkValue(halfResult.link) },
      [],
      `no blob is given for ${halfResult.link}`,
    ],
    [
      "a result of another call",
      { result: new LinkValue(pauseResult.link) },
      [pauseResult],
      `the object is written to ${pauseCall.result.link}, not to ${halfCall.result.link}`,
    ],
  ])("refuses a reply that holds %s", async (_, reply, attachments, reason) => {
    const [near, far] = channelEnds();
    far.receive(
      (message) => {
        const { id } = new DataObject(decodeBundle(message).root, callSchema).data;
        far.send(encodeMessage(replySchema, { id, ...reply }, attachments));
      },
      () => {},
    );
    await expect(new Caller(near).call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow(reason);
  });

  it("closes a channel that brings what is not a reply, and fails the calls that wait", async () => {
    const [near, far] = channelEnds();
    const isFarClosed = new Promise<void>((resolve) => far.receive(() => far.send(Uint8Array.of(1)), resolve));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("the channel closed before the reply");
    await isFarClosed;
    await expect(caller.call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("the channel is closed");
  });

  it.each([
    ["its own end", 0],
    ["the far end", 1],
  ])("fails the calls that wait when %s of the channel closes, and those made after", async (_, closingEnd) => {
    const ends = channelEnds();
    const caller = new Caller(ends[0]);
    const call = caller.call(halfCall, () => ({ dividend: 4 }));
    ends[closingEnd]?.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
    await expect(caller.call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("the channel is closed");
  });

  it("fails a call whose channel closes as its parameters are given, and sends nothing of it", async () => {
    const [near, far] = channelEnds();
    const messages: Uint8Array[] = [];
    const isFarClosed = new Promise<void>((resolve) => far.receive((message) => messages.push(message), resolve));
    const call = new Caller(near).call(halfCall, () => {
      near.close();
      return { dividend: 4 };
    });
    await expect(call).rejects.toThrow("the channel is closed");
    await isFarClosed;
    expect(messages).toEqual([]);
  });

  it.each([
    ["its own end", 0],
    ["the far end", 1],
  ])("is told of the close once %s of the channel closes, and not before", async (_, closingEnd) => {
    const ends = channelEnds();
    const caller = new Caller(ends[0]);
    let isTold = false;
    void caller.isToldOfClose.then(() => {
      isTold = true;
    });
    await setImmediate();
    expect(isTold).toBe(false);
    ends[closingEnd]?.close();
    await caller.isToldOfClose;
  });

  it("fails a call that cannot be written, and leaves nothing of it to fail when the channel closes", async () => {
    const [near, far] = channelEnds();
    const caller = new Caller(near);
    const unhandledRejections: unknown[] = [];
    const keep = (reason: unknown) => unhandledRejections.push(reason);
    process.on("unhandledRejection", keep);
    onTestFinished(() => void process.off("unhandledRejection", keep));
    await expect(caller.call(halfCall, () => ({ dividend: 0.5 }))).rejects.toThrow("a number is an integer");
    const call = caller.call(halfCall, () => ({ dividend: 4 }));
    far.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
    await setImmediate();
    expect(unhandledRejections).toEqual([]);
  });
});

describe("answerCalls", () => {
  async function replyTo(parameters: Blob, attachments: readonly Blob[]) {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    return new Promise<ValueMap>((resolve) => {
      near.receive(
        (message) => resolve(new DataObject(decodeBundle(message).root, replySchema).data),
        () => {},
      );
      near.send(encodeMessage(callSchema, { id: 7, parameters: new LinkValue(parameters.link) }, attachments));
    });
  }

  const encodedUnder = (schema: SchemaObject, data: ValueMap) =>
    new Blob(objectFormat.encode(new ObjectValue(schema.link, data)));

  it.each<[string, Blob, string]>([
    [
      "of a kind it has no answer to",
      encodedUnder(pauseCall.parameters, {}),
      `no call takes parameters written to ${pauseCall.parameters.link}`,
    ],
    ["whose parameters are not an object", new Blob(Uint8Array.of(1)), "not an object"],
    ["whose parameters do not fit it", encodedUnder(halfCall.parameters, {}), '["dividend"]: left out'],
    ["whose result cannot be written", encodedUnder(halfCall.parameters, { dividend: 3 }), "a number is an integer"],
  ])("answers a call %s with why it failed", async (_, parameters, reason) => {
    expect(await replyTo(parameters, [parameters])).toEqual({ id: 7, error: expect.stringContaining(reason) });
  });

  it("answers a call that does not attach its parameters with why it failed", async () => {
    const parameters = encodedUnder(halfCall.parameters, { dividend: 4 });
    expect(await replyTo(parameters, [])).toEqual({ id: 7, error: `no blob is given for ${parameters.link}` });
  });

  it("refuses two answers to calls whose parameters are written to one schema", () => {
    const [, far] = channelEnds();
    const otherAnswer = answerTo({ ...halfCall, result: pauseCall.result }, async () => ({}));
    expect(() => answerCalls(far, [halfAnswer, otherAnswer])).toThrow(
      `two calls take parameters written to ${halfCall.parameters.link}`,
    );
  });

  it("answers a call with what its answer throws before giving a promise", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, () => {
        throw new Error("nothing is halved today");
      }),
    ]);
    await expect(new Caller(near).call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("nothing is halved today");
  });

  it.each([
    ["is not a bundle", Uint8Array.of(1)],
    ["is a bundle of another object than a call", encodeMessage(halfCall.parameters, { dividend: 4 })],
  ])("closes a channel that brings what %s", async (_, message) => {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    const isClosed = new Promise<void>((resolve) => near.receive(() => {}, resolve));
    near.send(message);
    await isClosed;
  });

  it("is done once the channel closes with no call left to answer", async () => {
    const [near, far] = channelEnds();
    const isDone = answerCalls(far, [halfAnswer]);
    expect((await new Caller(near).call(halfCall, () => ({ dividend: 4 }))).result).toEqual({ half: 2 });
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
    new Caller(near).call(pauseCall, () => ({})).catch(() => {});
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
    await expect(new Caller(near).call(pauseCall, () => ({}))).rejects.toThrow("the channel closed before the reply");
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
    const calls = Promise.allSettled([caller.call(pauseCall, () => ({})), caller.call(pauseCall, () => ({}))]);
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
      answerTo(halfCall, async ({ dividend }) => {
        if (dividend === 0) throw new Error("no half of \ud83d");
        return { half: dividend / 2 };
      }),
    ]);
    const caller = new Caller(near);
    await expect(caller.call(halfCall, () => ({ dividend: 0 }))).rejects.toThrow(new Error("no half of \ufffd"));
    expect((await caller.call(halfCall, () => ({ dividend: 4 }))).result).toEqual({ half: 2 });
  });
});

describe("answerTo", () => {
  it("takes no answer that leaves out part of the result of its call, which the compiler checks", () => {
    answerTo(halfCall, async ({ dividend }) => ({ half: dividend / 2 }));
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, async () => ({}));
    const answerWithoutHalf = async () => ({});
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, answerWithoutHalf);
  });
});

describe("attachObject", () => {
  const pairSchema = schema("Pair", { left: integer(), right: integer() });
  const sumCall = {
    parameters: schema("Sum Parameters", { pair: link<DataObject>() }),
    result: schema("Sum Result", { sum: integer() }),
  };
  const sumAnswer = answerTo(sumCall, async ({ pair }, { attachments }) => {
    const { left, right } = (await readObject(attachments, pair.link, pairSchema)).data;
    return { sum: left + right };
  });

  it("gives the far end the object that its link is to", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [sumAnswer]);
    const { result } = await new Caller(near).call(sumCall, (attach) => ({
      pair: attachObject(attach, pairSchema, { left: 1, right: 2 }),
    }));
    expect(result).toEqual({ sum: 3 });
  });

  it("takes no data that leaves out a field of its schema, which the compiler checks", async () => {
    const [near] = channelEnds();
    const caller = new Caller(near);
    const dataWithoutRight = { left: 1 };
    const pairOf = (left: number) => ({ left });
    await expect(
      // @ts-expect-error: the schema holds `right`, which this data leaves out.
      caller.call(sumCall, (attach) => ({ pair: attachObject(attach, pairSchema, dataWithoutRight) })),
    ).rejects.toThrow('["right"]: left out');
    await expect(
      // @ts-expect-error: the schema holds `right`, which this data leaves out.
      caller.call(sumCall, (attach) => ({ pair: attachObject(attach, pairSchema, pairOf(1)) })),
    ).rejects.toThrow('["right"]: left out');
  });
});

describe("refuseCalls", () => {
  it("fails each call with the reason they are refused for", async () => {
    const [near, far] = channelEnds();
    refuseCalls(far, new Error("the store is not open"));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("the store is not open");
    await expect(caller.call(halfCall, () => ({ dividend: 6 }))).rejects.toThrow("the store is not open");
  });
});
