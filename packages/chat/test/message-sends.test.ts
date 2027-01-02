import { type Client, CurrentReading, selectLastValue } from "@estoc/app";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type DataObject, encodeObject, type Link } from "@estoc/object";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { startCarrier } from "../../carrier/test/fixtures.ts";
import { chatMessagesList, messageDeliveriesList } from "../src/app.ts";
import { type MessageSend, MessageSends, textSchema } from "../src/index.ts";
import { makeCardAt, offeredTerms, openPage, queryableOver, recordCardInFile, writtenCardAt } from "./pages.ts";

type Source = Pick<Client, "snapshot" | "readHeadOtherThan" | "readBlob" | "writeRoot">;

/** why: what is told of a send is collected at each change, as what is shown between two of them is seen too. */
function watchSends(source: Source) {
  const reading = new CurrentReading(source, async (snapshot) => ({
    messages: (await snapshot.pageOf(chatMessagesList, 0)).rows.map(({ data }) => data),
    messageDeliveries: (await snapshot.pageOf(messageDeliveriesList, 0)).rows.map(({ data }) => data),
  }));
  const sends = new MessageSends(source, reading);
  const sendsByText = (): Record<string, MessageSend | undefined> => {
    const messages = selectLastValue(reading.current)?.messages ?? [];
    return Object.fromEntries(messages.map(({ text, message }) => [text, sends.current.get(message.link)]));
  };
  const shownKinds: string[] = [];
  onTestFinished(
    sends.subscribe(() => {
      for (const send of Object.values(sendsByText()))
        if (send !== undefined && send.kind !== shownKinds.at(-1)) shownKinds.push(send.kind);
    }),
  );
  return {
    reading,
    sends,
    sendsByText,
    shownKinds,
    askAgain(text: string): void {
      const send = sendsByText()[text];
      assert(send !== undefined && "sendAgain" in send && send.sendAgain !== undefined);
      send.sendAgain();
    },
  };
}

async function startPair(backend?: BlobsBackend) {
  const carrier = await startCarrier({ offeredTerms });
  const queryable = queryableOver(backend);
  const [alicePage, bobPage] = [await openPage(queryable), await openPage()];
  await makeCardAt(carrier.origin, alicePage.client, "Alice");
  await makeCardAt(carrier.origin, bobPage.client, "Bob");
  const [alice, bob] = [await writtenCardAt(alicePage.client), await writtenCardAt(bobPage.client)];
  await recordCardInFile(
    await bobPage.client.bundleFileOf(await bobPage.client.readObject(bob.card.link)),
    alicePage.client,
  );
  return {
    carrier,
    queryable,
    alicePage,
    textToBob: (text: string) => ({
      from: alice.identity.link,
      to: bob.identity.link,
      body: encodeObject(textSchema, { text }),
    }),
    textsAtBob: async () =>
      (await (await bobPage.client.snapshot()).pageOf(chatMessagesList, 0)).rows.map(({ data }) => data.text),
  };
}

const sourceOver = (client: Client, changes: Partial<Source> = {}): Source => ({
  snapshot: () => client.snapshot(),
  readHeadOtherThan: (name) => client.readHeadOtherThan(name),
  readBlob: (link) => client.readBlob(link),
  writeRoot: (root) => client.writeRoot(root),
  ...changes,
});

const sourceReadUnless = (isFailing: { snapshot: boolean }, client: Client, changes: Partial<Source> = {}): Source =>
  sourceOver(client, {
    snapshot: async () => {
      if (isFailing.snapshot) throw new Error("the store reads nothing");
      return client.snapshot();
    },
    ...changes,
  });

const isDeliveryRequest = (root: DataObject) => root.type === deliverBundleSchema.link;

const sendAgain = expect.any(Function);
const longText = "a".repeat(1 << 17);

describe("a message that a page sends", () => {
  it("is told to be sending from when it is listed, and accepted once its mailbox took it, and nothing else between", async () => {
    const { alicePage, textToBob, textsAtBob } = await startPair();
    const delivery = Promise.withResolvers<void>();
    const { sends, sendsByText, shownKinds } = watchSends(
      sourceOver(alicePage.client, {
        writeRoot: async (root) => {
          if (isDeliveryRequest(root)) await delivery.promise;
          await alicePage.client.writeRoot(root);
        },
      }),
    );
    await sends.send(textToBob("hi Bob"));
    expect(sendsByText()).toEqual({ "hi Bob": { kind: "sending" } });
    expect(await textsAtBob()).toEqual([]);
    delivery.resolve();
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "accepted" } });
    await expect.poll(textsAtBob).toEqual(["hi Bob"]);
    expect(shownKinds).toEqual(["sending", "accepted"]);
  });

  it("is told to be unknown, with the problem that is recorded, where its mailbox is not reached", async () => {
    const { carrier, alicePage, textToBob } = await startPair();
    const { sends, sendsByText } = watchSends(alicePage.client);
    await carrier.close();
    await sends.send(textToBob("hi Bob"));
    await expect
      .poll(sendsByText)
      .toEqual({ "hi Bob": { kind: "unknown", problem: expect.any(String), failure: undefined, sendAgain } });
  });

  it("is told to be refused where its mailbox does not take it, and is sent again only once that is asked for", async () => {
    const { alicePage, textToBob } = await startPair();
    const deliveryRequests = new Set<Link<unknown>>();
    const { sends, sendsByText, askAgain } = watchSends(
      sourceOver(alicePage.client, {
        writeRoot: (root) => {
          if (isDeliveryRequest(root)) deliveryRequests.add(root.link);
          return alicePage.client.writeRoot(root);
        },
      }),
    );
    const refused = { kind: "refused", problem: expect.stringContaining("413"), failure: undefined, sendAgain };
    await sends.send(textToBob(longText));
    await expect.poll(sendsByText).toEqual({ [longText]: refused });
    expect(deliveryRequests.size).toBe(1);
    askAgain(longText);
    expect(sendsByText()).toEqual({ [longText]: { kind: "sending" } });
    await expect.poll(sendsByText).toEqual({ [longText]: refused });
    expect(deliveryRequests.size).toBe(2);
  });

  it("is not listed where it fails to be signed, which the one that sends it is told", async () => {
    const { alicePage, textToBob } = await startPair();
    const { reading, sends, sendsByText } = watchSends(
      sourceOver(alicePage.client, { writeRoot: () => Promise.reject(new Error("the disk is full")) }),
    );
    await expect(sends.send(textToBob("hi Bob"))).rejects.toThrow("the disk is full");
    expect(reading.current.kind).toBe("read");
    expect(sendsByText()).toEqual({});
  });

  it("is delivered where the store signed it and the page is told that this failed", async () => {
    const { alicePage, textToBob, textsAtBob } = await startPair();
    const { sends, sendsByText } = watchSends(
      sourceOver(alicePage.client, {
        writeRoot: async (root) => {
          await alicePage.client.writeRoot(root);
          if (!isDeliveryRequest(root)) throw new Error("the answer is lost");
        },
      }),
    );
    await sends.send(textToBob("hi Bob"));
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "accepted" } });
    await expect.poll(textsAtBob).toEqual(["hi Bob"]);
  });

  it("is delivered once the store is read again, where it fails to be read after the message is signed", async () => {
    const { alicePage, textToBob, textsAtBob } = await startPair();
    const isFailing = { snapshot: false };
    const { reading, sends, sendsByText } = watchSends(sourceReadUnless(isFailing, alicePage.client));
    await reading.readAgain();
    isFailing.snapshot = true;
    const send = sends.send(textToBob("hi Bob"));
    await expect.poll(() => reading.current.kind).toBe("failed");
    expect(await textsAtBob()).toEqual([]);
    isFailing.snapshot = false;
    await reading.readAgain();
    await send;
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "accepted" } });
  });
});

describe("a message that its mailbox did not take", () => {
  it("is not to be sent again while the store fails to be read", async () => {
    const { alicePage, textToBob } = await startPair();
    const isFailing = { snapshot: false };
    const { reading, sends, sendsByText } = watchSends(sourceReadUnless(isFailing, alicePage.client));
    const refused = { kind: "refused", problem: expect.stringContaining("413"), failure: undefined };
    await sends.send(textToBob(longText));
    await expect.poll(sendsByText).toEqual({ [longText]: { ...refused, sendAgain } });
    isFailing.snapshot = true;
    void reading.readAgain();
    await expect.poll(() => reading.current.kind).toBe("failed");
    expect(sendsByText()).toEqual({ [longText]: { ...refused, sendAgain: undefined } });
    isFailing.snapshot = false;
    await reading.readAgain();
    expect(sendsByText()).toEqual({ [longText]: { ...refused, sendAgain } });
  });
});

describe("a message that two pages of one store list", () => {
  it("is delivered once where one page sends it again before the other reads that it is signed", async () => {
    const { alicePage, textToBob } = await startPair();
    const deliveryRequests = new Set<Link<unknown>>();
    const isFailing = { snapshot: false };
    const writeRoot = (root: DataObject) => {
      if (isDeliveryRequest(root)) deliveryRequests.add(root.link);
      return alicePage.client.writeRoot(root);
    };
    const first = watchSends({ ...sourceReadUnless(isFailing, alicePage.client), writeRoot });
    const second = watchSends(sourceOver(alicePage.client, { writeRoot }));
    await first.reading.readAgain();
    isFailing.snapshot = true;
    const send = first.sends.send(textToBob(longText));
    await expect.poll(second.sendsByText).toEqual({ [longText]: { kind: "notSent", failure: undefined, sendAgain } });
    second.askAgain(longText);
    const refused = { kind: "refused", problem: expect.stringContaining("413"), failure: undefined, sendAgain };
    await expect.poll(second.sendsByText).toEqual({ [longText]: refused });

    isFailing.snapshot = false;
    await first.reading.readAgain();
    await send;
    await expect.poll(first.sendsByText).toEqual({ [longText]: refused });
    expect(deliveryRequests.size).toBe(1);
  });
});

describe("a send whose request fails to be written", () => {
  it("is told of its own message alone, which is sent once that is asked for again", async () => {
    const { alicePage, textToBob, textsAtBob } = await startPair();
    const failure = new Error("the disk is full");
    let isWritingFailing = true;
    const { sends, sendsByText, askAgain } = watchSends(
      sourceOver(alicePage.client, {
        writeRoot: async (root) => {
          if (isDeliveryRequest(root) && isWritingFailing) throw failure;
          await alicePage.client.writeRoot(root);
        },
      }),
    );
    const notSent = { kind: "notSent", failure: { error: failure }, sendAgain };
    await sends.send(textToBob("hi Bob"));
    await expect.poll(sendsByText).toEqual({ "hi Bob": notSent });
    isWritingFailing = false;
    await sends.send(textToBob("lunch?"));
    await expect.poll(sendsByText).toEqual({ "hi Bob": notSent, "lunch?": { kind: "accepted" } });

    askAgain("hi Bob");
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "accepted" }, "lunch?": { kind: "accepted" } });
    await expect.poll(async () => (await textsAtBob()).sort()).toEqual(["hi Bob", "lunch?"]);
  });
});

class LimitedBackend extends BlobsBackend {
  putsLeft = Number.POSITIVE_INFINITY;

  constructor() {
    super(nodeMemoryDatabase());
  }

  override put(...given: Parameters<BlobsBackend["put"]>): Promise<void> {
    return this.putsLeft-- > 0 ? super.put(...given) : Promise.reject(new Error("the disk is full"));
  }
}

describe("a send whose outcome fails to be written", () => {
  async function startPairLosingOutcomes() {
    const backend = new LimitedBackend();
    const pair = await startPair(backend);
    return {
      ...pair,
      backend,
      writeRoot: (root: DataObject) => {
        if (isDeliveryRequest(root)) backend.putsLeft = 1;
        return pair.alicePage.client.writeRoot(root);
      },
    };
  }

  it("is told to be awaited and why, and is not to be asked for again until the store is next opened and tells that it is unknown", async () => {
    const { backend, queryable, alicePage, textToBob, textsAtBob, writeRoot } = await startPairLosingOutcomes();
    const { sends, sendsByText, shownKinds } = watchSends(sourceOver(alicePage.client, { writeRoot }));
    await sends.send(textToBob("hi Bob"));
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "awaited", failure: { error: expect.any(Error) } } });
    expect(shownKinds).toEqual(["sending", "awaited"]);

    backend.putsLeft = Number.POSITIVE_INFINITY;
    await alicePage.close();
    const reopened = watchSends((await openPage(queryable)).client);
    await expect
      .poll(reopened.sendsByText)
      .toEqual({ "hi Bob": { kind: "unknown", problem: expect.any(String), failure: undefined, sendAgain } });
    reopened.askAgain("hi Bob");
    await expect.poll(reopened.sendsByText).toEqual({ "hi Bob": { kind: "accepted" } });
    await expect.poll(textsAtBob).toEqual(["hi Bob"]);
  });

  it("is told to be awaited and why once the store is read again, where it failed to be read as well", async () => {
    const { alicePage, textToBob, textsAtBob, writeRoot } = await startPairLosingOutcomes();
    const isFailing = { snapshot: false };
    const { reading, sends, sendsByText, shownKinds } = watchSends(
      sourceReadUnless(isFailing, alicePage.client, {
        writeRoot: (root) => {
          isFailing.snapshot = isDeliveryRequest(root);
          return writeRoot(root);
        },
      }),
    );
    await sends.send(textToBob("hi Bob"));
    await expect.poll(textsAtBob).toEqual(["hi Bob"]);
    await expect.poll(() => reading.current.kind).toBe("failed");
    expect(sendsByText()).toEqual({ "hi Bob": { kind: "sending" } });
    isFailing.snapshot = false;
    await reading.readAgain();
    await expect.poll(sendsByText).toEqual({ "hi Bob": { kind: "awaited", failure: { error: expect.any(Error) } } });
    expect(shownKinds).toEqual(["sending", "awaited"]);
  });

  it("is told to be awaited and not to be sending by another page, with why what that page itself asked for failed", async () => {
    const { alicePage, textToBob, writeRoot } = await startPairLosingOutcomes();
    const failure = new Error("the request is not written");
    const first = watchSends(
      sourceOver(alicePage.client, {
        writeRoot: async (root) => {
          if (isDeliveryRequest(root)) throw failure;
          await writeRoot(root);
        },
      }),
    );
    const second = watchSends(sourceOver(alicePage.client, { writeRoot }));
    await first.sends.send(textToBob("hi Bob"));
    await expect.poll(second.sendsByText).toEqual({ "hi Bob": { kind: "notSent", failure: undefined, sendAgain } });
    second.askAgain("hi Bob");
    await expect.poll(first.sendsByText).toEqual({ "hi Bob": { kind: "awaited", failure: { error: failure } } });
    await expect
      .poll(second.sendsByText)
      .toEqual({ "hi Bob": { kind: "awaited", failure: { error: expect.any(Error) } } });
  });
});
