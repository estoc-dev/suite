import { setImmediate } from "node:timers/promises";
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  AbsentBlob,
  type Blob,
  Closure,
  DataObject,
  type DataWithTargetsOf,
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  type SchemaObject,
  Scope,
  schemaRoot,
  scopeHolding,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { callSchema, replySchema } from "../src/call.ts";
import { answerCalls, answerTo, Caller, type Channel, refuseCalls, type SharedBlobs } from "../src/index.ts";
import { noSharedBlobs, ReceivedMessage } from "../src/message.ts";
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

const reverseBlob = ({ bytes }: Blob) => decodeBlob(bytes.toReversed());

const reversalAnswer = answerTo(reversalCall, async (parameters) => ({
  reversedBlob: reverseBlob(await parameters.readLinkedBlob(parameters.data.blob.link)),
}));

const pairSchema = schema("Pair", { left: integer(), right: integer() });

const sumCall = {
  parameters: schema("Sum Parameters", { pair: link<DataObject>() }),
  result: schema("Sum Result", { sum: integer() }),
};

const sumAnswer = answerTo(sumCall, async (parameters) => {
  const { left, right } = new DataObject(await parameters.readLinkedObject(parameters.data.pair.link), pairSchema).data;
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

function encodeMessage<F extends SchemaObject>(
  schema: F,
  data: NoInfer<DataWithTargetsOf<F>>,
  attachments: Iterable<Blob> = [],
) {
  const object = encodeObject(schema, data);
  return encodeBundle(object.link, [object, ...attachments]);
}

const encodeUnderSchema = (schema: SchemaObject, data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(schema.link, data)));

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

  it("gives the far end the blob that its parameters are written of, and is given the blob that the result is written of", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [reversalAnswer]);
    const blob = decodeBlob(Uint8Array.of(1, 2, 3));
    const result = await new Caller(near).call(reversalCall, { blob });
    expect(await result.readLinkedBlob(result.data.reversedBlob.link)).toEqual(decodeBlob(Uint8Array.of(3, 2, 1)));
  });

  it("gives the far end the closure of its parameters, with that of an object that they are written of", async () => {
    const [near, far] = channelEnds();
    const closures = Promise.withResolvers<Closure>();
    answerCalls(far, [
      answerTo(sumCall, async (parameters) => {
        closures.resolve(await Closure.readFrom(parameters));
        return { sum: 0 };
      }),
    ]);
    const pair = encodeObject(pairSchema, { left: 1, right: 2 });
    await new Caller(near).call(sumCall, { pair });
    const { blobs } = await closures.promise;
    expect([...blobs.keys()].sort()).toEqual(
      [pair, pairSchema, schemaRoot, sumCall.parameters, encodeObject(sumCall.parameters, { pair })]
        .map(({ link }) => link)
        .sort(),
    );
  });

  it("closes a channel that brings what is not a reply, and fails the calls that wait", async () => {
    const [near, far] = channelEnds();
    const isFarClosed = new Promise<void>((resolve) => far.receive(() => far.send(Uint8Array.of(1)), resolve));
    const caller = new Caller(near);
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the channel closed before the reply");
    await isFarClosed;
    await expect(caller.call(halfCall, { dividend: 4 })).rejects.toThrow("the channel is closed");
  });

  it("fails the call whose reply leaves out a blob that its result links to, and is given the reply to the call after it", async () => {
    const [near, far] = channelEnds();
    const result = encodeObject(reversalCall.result, {
      reversedBlob: decodeBlob(Uint8Array.of(3, 2, 1)),
    });
    const replies = [
      encodeUnderSchema(replySchema, { id: 1, result: new LinkValue(result.link) }),
      encodeUnderSchema(replySchema, { id: 2, error: "nothing is reversed today" }),
    ];
    far.receive(
      () => {
        const reply = replies.shift();
        if (reply !== undefined) far.send(encodeBundle(reply.link, [reply, result, reversalCall.result]));
      },
      () => {},
    );
    const caller = new Caller(near);
    const blob = decodeBlob(Uint8Array.of(1, 2, 3));
    await expect(caller.call(reversalCall, { blob })).rejects.toBeInstanceOf(AbsentBlob);
    await expect(caller.call(reversalCall, { blob })).rejects.toThrow("nothing is reversed today");
  });

  describe("whose call is still written when a reply that names it comes", () => {
    // why: the early reply gives its whole closure and another half than the far end answers with, so that what the
    // call is given tells which of the two replies it took.
    const callRepliedToEarly = () => {
      const [near, far] = channelEnds();
      answerCalls(far, [halfAnswer]);
      const written = Promise.withResolvers<void>();
      const earlyReplyArrival = Promise.withResolvers<void>();
      const nearTellingArrival: Channel = {
        ...near,
        receive(onMessage, onClose) {
          near.receive((message) => {
            onMessage(message);
            earlyReplyArrival.resolve();
          }, onClose);
        },
      };
      const caller = new Caller(nearTellingArrival, {
        scope: emptyScope,
        isKnownToHold: () => written.promise.then(() => false),
      });
      const call = caller.call(halfCall, { dividend: 4 });
      const earlyResult = encodeObject(halfCall.result, { half: 7 });
      far.send(encodeMessage(replySchema, { id: 1, result: earlyResult }, [earlyResult, halfCall.result]));
      return { call, written, earlyReplyArrival: earlyReplyArrival.promise };
    };

    it("takes the reply that comes once the call is sent, and not the one before it", async () => {
      const { call, written, earlyReplyArrival } = callRepliedToEarly();
      await earlyReplyArrival;
      written.resolve();
      expect((await call).data).toEqual({ half: 2 });
    });

    it("fails where the call cannot be written, and takes no reply", async () => {
      const { call, written, earlyReplyArrival } = callRepliedToEarly();
      await earlyReplyArrival;
      written.reject(new Error("the blobs cannot be read"));
      await expect(call).rejects.toThrow("the blobs cannot be read");
    });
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
  const encodeCall = (parameters: Blob, attachments: readonly Blob[]) => {
    const call = encodeUnderSchema(callSchema, { id: 7, parameters: new LinkValue(parameters.link) });
    return encodeBundle(call.link, [call, ...attachments]);
  };

  async function replyTo(parameters: Blob, attachments: readonly Blob[]) {
    const [near, far] = channelEnds();
    answerCalls(far, [halfAnswer]);
    return new Promise<ValueMap>((resolve, reject) => {
      near.receive(
        (message) => resolve(new ReceivedMessage(message, replySchema, noSharedBlobs).data),
        () => reject(new Error("the channel closed before the reply")),
      );
      near.send(encodeCall(parameters, attachments));
    });
  }

  it.each<[string, Blob, readonly Blob[], string]>([
    [
      "of a kind it has no answer to",
      encodeUnderSchema(pauseCall.parameters, {}),
      [pauseCall.parameters],
      `no call takes parameters written to ${pauseCall.parameters.link}`,
    ],
    ["whose parameters are not an object", decodeBlob(Uint8Array.of(1)), [], "not an object"],
    [
      "whose parameters do not fit it",
      encodeUnderSchema(halfCall.parameters, {}),
      [halfCall.parameters],
      '["dividend"]: left out',
    ],
    [
      "whose result cannot be written",
      encodeUnderSchema(halfCall.parameters, { dividend: 3 }),
      [halfCall.parameters],
      "a number is an integer",
    ],
  ])("answers a call %s with why it failed", async (_, parameters, schemas, reason) => {
    expect(await replyTo(parameters, [parameters, ...schemas])).toEqual({
      id: 7,
      error: expect.stringContaining(reason),
    });
  });

  it.each<[string, readonly Blob[]]>([
    ["its parameters", []],
    ["the schema of its parameters", [encodeUnderSchema(halfCall.parameters, { dividend: 4 })]],
  ])(
    "answers a call that leaves out %s with the blob that is absent, starts no answer to it, and answers the call after it",
    async (_, attachments) => {
      const [near, far] = channelEnds();
      let isAnswered = false;
      answerCalls(far, [
        answerTo(halfCall, async () => {
          isAnswered = true;
          return { half: 2 };
        }),
      ]);
      const arrivals = [Promise.withResolvers<ValueMap>(), Promise.withResolvers<ValueMap>()];
      let arrivalCount = 0;
      near.receive(
        (message) => {
          arrivals[arrivalCount]?.resolve(new ReceivedMessage(message, replySchema, noSharedBlobs).data);
          arrivalCount += 1;
        },
        () => {},
      );
      const parameters = encodeUnderSchema(halfCall.parameters, { dividend: 4 });
      near.send(encodeCall(parameters, attachments));
      expect(await arrivals[0]?.promise).toEqual({ id: 7, error: expect.stringMatching(/sha256:[0-9a-f]{64}/) });
      expect(isAnswered).toBe(false);
      near.send(encodeCall(parameters, [parameters, halfCall.parameters]));
      expect(await arrivals[1]?.promise).toEqual({ id: 7, result: expect.any(LinkValue) });
    },
  );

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

  it("gives an answer a signal that aborts once the channel closes, and is done once an answer that waited for that has ended", async () => {
    const [near, far] = channelEnds();
    const start = Promise.withResolvers<boolean>();
    const isDone = answerCalls(far, [
      answerTo(pauseCall, (_, channelClose) => {
        start.resolve(channelClose.aborted);
        return new Promise((_, reject) => {
          channelClose.addEventListener("abort", () => reject(channelClose.reason));
        });
      }),
    ]);
    const call = expect(new Caller(near).call(pauseCall, {})).rejects.toThrow("the channel closed before the reply");
    expect(await start.promise).toBe(false);
    near.close();
    await isDone;
    await call;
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
    return { scope: new Scope(async (link) => held.get(link)), isKnownToHold: (link) => held.has(link) };
  };
  const attachedLinks = (message: Uint8Array | undefined, links: readonly Link<unknown>[]) => {
    const attachedBlobs = message === undefined ? [] : decodeBundle(message).blobs;
    const attached = new Set(Array.from(attachedBlobs, ({ link }) => link));
    return links.filter((link) => attached.has(link));
  };

  const echoCall = {
    parameters: schema("Echo Parameters", { object: link<DataObject>() }),
    result: schema("Echo Result", { object: link<DataObject>() }),
  };
  const echoAnswer = answerTo(echoCall, async (parameters) => ({
    object: new DataObject(await parameters.readLinkedObject(parameters.data.object.link), pairSchema),
  }));

  it("attach neither a blob that the other is known to hold nor what it links to, and read them of those blobs", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, pairSchema, schemaRoot);
    const sentCalls: Uint8Array[] = [];
    const sentReplies: Uint8Array[] = [];
    answerCalls(channelNoting(far, sentReplies), [echoAnswer], sharedBlobs);
    const caller = new Caller(channelNoting(near, sentCalls), sharedBlobs);
    const result = await caller.call(echoCall, { object: pair });
    const echoedPair = await result.readLinkedObject(result.data.object.link);
    expect(new DataObject(echoedPair, pairSchema).data).toEqual(pair.data);
    const pairLinks = [pair, pairSchema, schemaRoot].map(({ link }) => link);
    expect([...(await Closure.readFrom(echoedPair)).blobs.keys()].sort()).toEqual(pairLinks.toSorted());
    expect(attachedLinks(sentCalls[0], pairLinks)).toEqual([]);
    expect(attachedLinks(sentReplies[0], pairLinks)).toEqual([]);
  });

  it("ask the blobs that both hold, of what a reply leaves out, for the blobs that it links to and not for what those link to", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, pairSchema, schemaRoot);
    const askedLinks: Link<unknown>[] = [];
    answerCalls(far, [echoAnswer], sharedBlobs);
    const caller = new Caller(near, {
      ...sharedBlobs,
      scope: new Scope((link) => {
        askedLinks.push(link);
        return sharedBlobs.scope.get(link);
      }),
    });
    const result = await caller.call(echoCall, { object: pair });
    expect(askedLinks).toEqual([pair.link]);
    expect(new DataObject(await result.readLinkedObject(result.data.object.link), pairSchema).data).toEqual(pair.data);
  });

  it("fail the call whose reply leaves out a blob that this end is known to hold and does not give, and not the call after it", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, pairSchema, schemaRoot);
    answerCalls(far, [echoAnswer, halfAnswer], sharedBlobs);
    const caller = new Caller(near, { scope: emptyScope, isKnownToHold: () => false });
    const absence = await caller.call(echoCall, { object: pair }).catch((error: unknown) => error);
    expect(absence).toBeInstanceOf(AbsentBlob);
    expect(absence).toMatchObject({ link: pair.link });
    expect((await caller.call(halfCall, { dividend: 4 })).data).toEqual({ half: 2 });
  });

  it("fail the call whose reply leaves out a blob that those both hold could not be read for, and not the call after it", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, pairSchema, schemaRoot);
    answerCalls(far, [echoAnswer], sharedBlobs);
    let isFailing = true;
    const caller = new Caller(near, {
      ...sharedBlobs,
      scope: new Scope(async (link) => {
        if (isFailing) throw new Error("the blob cannot be read");
        return sharedBlobs.scope.get(link);
      }),
    });
    await expect(caller.call(echoCall, { object: pair })).rejects.toThrow("the blob cannot be read");
    isFailing = false;
    const result = await caller.call(echoCall, { object: pair });
    expect(result.data.object.link).toBe(pair.link);
  });

  it("answer a call that links to two blobs it leaves out only once both are read, though the reading of one has failed, with why it failed and with no answer started", async () => {
    const [near, far] = channelEnds();
    const sharedBlobs = sharedBlobsOf(pair, pairSchema, echoCall.parameters, schemaRoot);
    const isLaterReadBegun = Promise.withResolvers<void>();
    const laterRead = Promise.withResolvers<void>();
    let isAnswered = false;
    let isRepliedTo = false;
    answerCalls(
      far,
      [
        answerTo(echoCall, async (parameters, channelClose) => {
          isAnswered = true;
          return echoAnswer.writeResult(parameters, channelClose).then(() => ({ object: pair }));
        }),
      ],
      {
        scope: new Scope(async (link) => {
          if (link === pair.link) throw new Error("the blob cannot be read");
          if (link === echoCall.parameters.link) {
            isLaterReadBegun.resolve();
            await laterRead.promise;
          }
          return sharedBlobs.scope.get(link);
        }),
        isKnownToHold: () => false,
      },
    );
    const caller = new Caller(near, sharedBlobs);
    const call = caller.call(echoCall, { object: pair }).finally(() => {
      isRepliedTo = true;
    });
    const failure = expect(call).rejects.toThrow("the blob cannot be read");
    await isLaterReadBegun.promise;
    await setImmediate();
    expect(isRepliedTo).toBe(false);
    laterRead.resolve();
    await failure;
    expect(isAnswered).toBe(false);
  });

  it("attach a blob that the other is not known to hold, though it is among the blobs that this end reads", async () => {
    const [near, far] = channelEnds();
    const sentCalls: Uint8Array[] = [];
    answerCalls(far, [sumAnswer]);
    const caller = new Caller(channelNoting(near, sentCalls), {
      scope: scopeHolding(pair),
      isKnownToHold: () => false,
    });
    expect((await caller.call(sumCall, { pair })).data).toEqual({ sum: 3 });
    expect(attachedLinks(sentCalls[0], [pair.link])).toEqual([pair.link]);
  });

  it("answer a call with why the blobs that both hold could not be read, and the calls after it once they are read", async () => {
    const [near, far] = channelEnds();
    let isFailing = true;
    answerCalls(far, [halfAnswer], {
      scope: emptyScope,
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
