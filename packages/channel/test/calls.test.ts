import { setImmediate } from "node:timers/promises";
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  AbsentBlob,
  Blob,
  Closure,
  DataObject,
  type DataOf,
  encodeObject,
  HeldBlobs,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  readObject,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { callSchema, replySchema } from "../src/call.ts";
import { answerCalls, answerTo, Caller, type Channel, refuseCalls, type SharedBlobs } from "../src/index.ts";
import { halfCall } from "./call-kinds.ts";
import { channelEnds } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ data: { dividend } }) => ({ half: dividend / 2 }));

const pauseCall = {
  parameters: schema("Pause Parameters", {}),
  result: schema("Pause Result", {}),
};

const reversalCall = {
  parameters: schema("Reversal Parameters", { blob: link() }),
  result: schema("Reversal Result", { reversedBlob: link() }),
};

const reverseBlob = ({ bytes }: Blob) => new Blob(bytes.toReversed());

const reversalAnswer = answerTo(reversalCall, async (parameters) => ({
  reversedBlob: new LinkValue(reverseBlob(await parameters.readLinkedBlob(parameters.data.blob.link))),
}));

const pairSchema = schema("Pair", { left: integer(), right: integer() });

const sumCall = {
  parameters: schema("Sum Parameters", { pair: link<DataObject>() }),
  result: schema("Sum Result", { sum: integer() }),
};

const sumAnswer = answerTo(sumCall, async (parameters) => {
  const { left, right } = (await readObject(parameters, parameters.data.pair.link, pairSchema)).data;
  return { sum: left + right };
});

function channelNoting(channel: Channel, sentMessages: Uint8Array[]): Channel {
  return {
    ...channel,
    send(message) {
      sentMessages.push(message);
      channel.send(message);
    },
  };
}

function encodeMessage<F extends SchemaObject>(schema: F, data: NoInfer<DataOf<F>>, attachments: Iterable<Blob> = []) {
  const object = encodeObject(schema, data);
  return encodeBundle(object.link, [object, ...attachments]);
}

describe("a caller", () => {
  it("is given what the far end answers its call with", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    expect((await new Caller(near).call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
  });

  it("fails a call with the reason the far end gives", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(halfCall, async () => {
        throw new Error("nothing is halved today");
      }),
    ]);
    await expect(new Caller(near).call(halfCall, { dividend: 4 })).rejects.toThrow("nothing is halved today");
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
    expect((await caller.call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
    pause.resolve();
    expect((await earlier).data).toEqual({});
  });

  it("gives the far end the blob that a link of its parameters holds, and is given the blob that a link of the result holds", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [reversalAnswer]);
    const blob = new Blob(Uint8Array.of(1, 2, 3));
    const result = await new Caller(near).call(reversalCall, { blob: new LinkValue(blob) });
    expect(await result.readLinkedBlob(result.data.reversedBlob.link)).toEqual(new Blob(Uint8Array.of(3, 2, 1)));
  });

  it("gives the far end the closure of its parameters, with that of an object which a link of them holds", async () => {
    const [near, far] = channelEnds();
    const closures = Promise.withResolvers<Closure<DataObject>>();
    answerCalls(far, [
      answerTo(sumCall, async (parameters) => {
        closures.resolve(await Closure.readFrom(parameters));
        return { sum: 0 };
      }),
    ]);
    const pair = encodeObject(pairSchema, { left: 1, right: 2 });
    await new Caller(near).call(sumCall, { pair: new LinkValue(pair) });
    const { blobs } = await closures.promise;
    expect([...blobs.keys()].sort()).toEqual(
      [pair, ...pairSchema.blobs, sumCall.parameters, encodeObject(sumCall.parameters, { pair: new LinkValue(pair) })]
        .map(({ link }) => link)
        .sort(),
    );
  });

  it("gives the far end none of a blob that its parameters link to by a link alone, and is given none for such a link of the result", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [
      answerTo(reversalCall, async (parameters) => {
        const { blob } = parameters.data;
        await expect(parameters.readLinkedBlob(blob.link)).rejects.toThrow(new AbsentBlob(blob.link));
        return { reversedBlob: blob };
      }),
    ]);
    const blob = new LinkValue(new Blob(Uint8Array.of(1, 2, 3)).link);
    const result = await new Caller(near).call(reversalCall, { blob });
    expect(result.data.reversedBlob).toEqual(blob);
    await expect(result.readLinkedBlob(blob.link)).rejects.toThrow(new AbsentBlob(blob.link));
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
    await expect(new Caller(near).call(halfCall, { dividend: 4 })).rejects.toThrow(reason);
  });

  it("closes a channel that brings what is not a reply, and fails the calls that wait", async () => {
    const [near, far] = channelEnds();
    const isFarClosed = new Promise<void>((resolve) => far.receive(() => far.send(Uint8Array.of(1)), resolve));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the channel closed before the reply");
    await isFarClosed;
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the channel is closed");
  });

  it.each([
    ["its own end", 0],
    ["the far end", 1],
  ])("fails the calls that wait when %s of the channel closes, and those made after", async (_, closingEnd) => {
    const ends = channelEnds();
    const caller = new Caller(ends[0]);
    const call = caller.call(halfCall, { dividend: 4 });
    ends[closingEnd]?.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the channel is closed");
  });

  it("fails a call whose channel closes while its message is written, and sends nothing of it", async () => {
    const [near, far] = channelEnds();
    const messages: Uint8Array[] = [];
    const isFarClosed = new Promise<void>((resolve) => far.receive((message) => messages.push(message), resolve));
    const call = new Caller(near).call(halfCall, { dividend: 4 });
    near.close();
    await expect(call).rejects.toThrow("the channel closed before the reply");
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
    await expect(caller.call(halfCall, { dividend: 0.5 })).rejects.toThrow("a number is an integer");
    const call = caller.call(halfCall, { dividend: 4 });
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
    await expect(new Caller(near).call(halfCall, { dividend: 4 })).rejects.toThrow("nothing is halved today");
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
    expect((await new Caller(near).call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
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
      answerTo(halfCall, async ({ data: { dividend } }) => {
        if (dividend === 0) throw new Error("no half of \ud83d");
        return { half: dividend / 2 };
      }),
    ]);
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { dividend: 0 })).rejects.toThrow(new Error("no half of \ufffd"));
    expect((await caller.call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
  });
});

describe("answerTo", () => {
  it("takes no answer that leaves out part of the result of its call, which the compiler checks", () => {
    answerTo(halfCall, async ({ data: { dividend } }) => ({ half: dividend / 2 }));
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, async () => ({}));
    const answerWithoutHalf = async () => ({});
    // @ts-expect-error: the result of the call holds `half`, which this answer leaves out.
    answerTo(halfCall, answerWithoutHalf);
  });
});

describe("the ends of a channel that are given the blobs that both hold", () => {
  const pair = encodeObject(pairSchema, { left: 1, right: 2 });
  const sharedBlobsOf = (...blobs: readonly Blob[]): SharedBlobs => {
    const held = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
    return { get: (link) => held.get(link), isKnownToHold: (link) => held.has(link) };
  };
  const attachedLinks = (message: Uint8Array | undefined, links: readonly Link<unknown>[]) => {
    const attachments = message && decodeBundle(message);
    return links.filter((link) => attachments?.get(link) !== undefined);
  };

  const echoCall = {
    parameters: schema("Echo Parameters", { object: link<DataObject>() }),
    result: schema("Echo Result", { object: link<DataObject>() }),
  };
  const echoAnswer = answerTo(echoCall, async (parameters) => ({
    object: new LinkValue(await readObject(parameters, parameters.data.object.link, pairSchema)),
  }));

  it("attach neither a blob that the other is known to hold nor what it links to, and read them of those blobs", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, ...pairSchema.blobs);
    const sentCalls: Uint8Array[] = [];
    const sentReplies: Uint8Array[] = [];
    answerCalls(channelNoting(far, sentReplies), [echoAnswer], sharedBlobs);
    const caller = new Caller(channelNoting(near, sentCalls), sharedBlobs);
    const result = await caller.call(echoCall, { object: new LinkValue(pair) });
    expect((await readObject(result, result.data.object.link, pairSchema)).data).toEqual(pair.data);
    const pairLinks = [pair, ...pairSchema.blobs].map(({ link }) => link);
    expect(attachedLinks(sentCalls[0], pairLinks)).toEqual([]);
    expect(attachedLinks(sentReplies[0], pairLinks)).toEqual([]);
  });

  it("attach a blob that the other is not known to hold, though it is among the blobs that this end reads", async () => {
    const [near, far] = channelEnds();
    const sentCalls: Uint8Array[] = [];
    answerCalls(far, [sumAnswer]);
    const held = new HeldBlobs([pair]);
    const caller = new Caller(channelNoting(near, sentCalls), {
      get: (link) => held.get(link),
      isKnownToHold: () => false,
    });
    expect((await caller.call(sumCall, { pair: new LinkValue(pair) })).data).toEqual({ sum: 3 });
    expect(attachedLinks(sentCalls[0], [pair.link])).toEqual([pair.link]);
  });

  it("answer a call with why the blobs that both hold could not be read, and the calls after it once they are read", async () => {
    const [near, far] = channelEnds();
    let isFailing = true;
    answerCalls(far, [halfAnswer], {
      get: () => undefined,
      isKnownToHold() {
        if (isFailing) throw new Error("the blobs cannot be read");
        return false;
      },
    });
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the blobs cannot be read");
    isFailing = false;
    expect((await caller.call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
  });
});

describe("refuseCalls", () => {
  it("fails each call with the reason they are refused for", async () => {
    const [near, far] = channelEnds();
    refuseCalls(far, new Error("the store is not open"));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the store is not open");
    await expect(caller.call(halfCall, { dividend: 6 })).rejects.toThrow("the store is not open");
  });
});
