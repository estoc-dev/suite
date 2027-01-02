import { DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot, roots } from "@estoc/query";
import { boolean, integer, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { BlobsBackend, type Snapshot, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  ActionHost,
  actionOver,
  type Clock,
  recomputableService,
  singleAnswerService,
  singleAttemptService,
  writtenObjectsOf,
} from "../src/index.ts";

const wordSchema = schema("Word", { text: string() });
const lengthSchema = schema("Length", { word: link<DataObject<typeof wordSchema>>(), length: integer() });
const word = (text: string) => encodeObject(wordSchema, { text });

const recordedLengths = roots.rowsOf(lengthSchema);
const unmeasuredWords = heldBlobs.rowsOf(wordSchema).subtracting(recordedLengths.blobsLinkedAt("word"));

function measuringService() {
  const askedTexts: string[] = [];
  const service = recomputableService(unmeasuredWords, async (word) => {
    askedTexts.push(word.data.text);
    if (word.data.text === "") throw new Error("the word is empty");
    return encodeObject(lengthSchema, { word, length: word.data.text.length });
  });
  return { service, askedTexts };
}

const parityOfLengthSchema = schema("Parity Of Length", {
  length: link<DataObject<typeof lengthSchema>>(),
  isEven: boolean(),
});

const recordedParities = roots.rowsOf(parityOfLengthSchema);
const lengthsWithoutParity = heldBlobs.rowsOf(lengthSchema).subtracting(recordedParities.blobsLinkedAt("length"));

const parityService = recomputableService(lengthsWithoutParity, async (length) =>
  encodeObject(parityOfLengthSchema, { length, isEven: length.data.length % 2 === 0 }),
);

const translationSchema = schema("Translation", {
  word: link<DataObject<typeof wordSchema>>(),
  translatedWord: link<DataObject<typeof wordSchema>>(),
});
const dictionaryEntrySchema = schema("Dictionary Entry", {
  text: string(),
  translatedWord: link<DataObject<typeof wordSchema>>(),
});

const recordedTranslations = roots.rowsOf(translationSchema);
const untranslatedWords = roots.rowsOf(wordSchema).subtracting(recordedTranslations.blobsLinkedAt("word"));

const translatingService = singleAnswerService(
  untranslatedWords,
  async (word) => roots.rowsOf(dictionaryEntrySchema).rowsWhere("text", word.data.text),
  async (word, entry) =>
    encodeObject(translationSchema, {
      word,
      translatedWord: await entry.readLinkedBlob(entry.data.translatedWord.link),
    }),
);

const postingSchema = schema("Posting", { word: link<DataObject<typeof wordSchema>>(), after: optional(link()) });
const postedSchema = schema("Posted", {
  posting: link<DataObject<typeof postingSchema>>(),
  isKnown: boolean(),
  at: unixMilliseconds(),
});

const recordedPosted = roots.rowsOf(postedSchema);
const unansweredPostings = roots.rowsOf(postingSchema).subtracting(recordedPosted.blobsLinkedAt("posting"));

const postingService = (post: (posting: DataObject<typeof postingSchema>) => Promise<void>) =>
  singleAttemptService(
    unansweredPostings,
    async (posting, clock) => {
      await post(posting);
      return encodeObject(postedSchema, { posting, isKnown: true, at: clock() });
    },
    (posting, at) => encodeObject(postedSchema, { posting, isKnown: false, at }),
  );

const newQueryable = (store = new Store(new BlobsBackend(memoryDatabase()))): Queryable =>
  new TableQueryable(store, memoryDatabase());

const write = actionOver(
  schema("Write Words", {
    first: link<DataObject<typeof wordSchema>>(),
    second: link<DataObject<typeof wordSchema>>(),
  }),
  schema("Wrote Words", {}),
  async (request, _, clock) => {
    const { first, second } = request.data;
    return {
      result: {},
      roots: writtenObjectsOf(
        [await request.readLinkedObject(first.link), await request.readLinkedObject(second.link)],
        clock(),
      ),
    };
  },
);

const requestToWrite = (first: string, second: string) =>
  encodeObject(write.requestSchema, { first: word(first), second: word(second) });

async function readLengths(queryable: Queryable, head = queryable.store.readHead()): Promise<Map<string, number>> {
  const lengths = new Map<string, number>();
  for (const row of await readRows(new QueryableSnapshot(queryable, await head), recordedLengths)) {
    const word = new DataObject(await row.readLinkedObject(row.data.word.link), wordSchema);
    lengths.set(word.data.text, row.data.length);
  }
  return lengths;
}

class StoreKeepingHeads extends Store {
  readonly heads: Snapshot[] = [];

  override async commit(roots: Iterable<TaggedObject>) {
    await super.commit(roots);
    this.heads.push(await this.readHead());
  }
}

describe("a host of a service", () => {
  it("commits the answers to the requests that the roots of an action lead to along with the roots", async () => {
    const queryable = newQueryable();
    const host = new ActionHost(queryable, () => 0, [measuringService().service]);
    const emptyHead = await (await queryable.store.readHead()).readName();
    const nextHead = queryable.store.readHeadOtherThan(emptyHead, new AbortController().signal);
    await host.perform(write, requestToWrite("ace", "king"));
    expect(await readLengths(queryable, nextHead)).toEqual(
      new Map([
        ["ace", 3],
        ["king", 4],
      ]),
    );
  });

  it("gives of an action the roots that the action answered with, and not the answers of the service", async () => {
    const host = new ActionHost(newQueryable(), () => 0, [measuringService().service]);
    const { roots } = await host.perform(write, requestToWrite("ace", "king"));
    expect(roots.map(({ link }) => link)).toEqual(
      writtenObjectsOf([word("ace"), word("king")], 0).map(({ link }) => link),
    );
  });

  it("commits the roots of an action, and the answers to the other requests, where answering one throws", async () => {
    const queryable = newQueryable();
    const host = new ActionHost(queryable, () => 0, [measuringService().service]);
    await host.perform(write, requestToWrite("", "king"));
    expect(await queryable.store.get(word("").link)).toBeDefined();
    expect(await readLengths(queryable)).toEqual(new Map([["king", 4]]));
  });

  it("answers what the store holds and has no answer to, and does not ask of the rest again", async () => {
    const queryable = newQueryable();
    await new ActionHost(queryable, () => 0, [measuringService().service]).perform(write, requestToWrite("ace", ""));
    await queryable.store.commit([word("queen")]);

    const { service, askedTexts } = measuringService();
    await new ActionHost(queryable, () => 0, [service]).answerHeldRequests();
    expect(askedTexts.sort()).toEqual(["", "queen"]);
    expect(await readLengths(queryable)).toEqual(
      new Map([
        ["ace", 3],
        ["queen", 5],
      ]),
    );
  });
});

describe("a host of two services, one of which answers the answers of the other", () => {
  describe.each([
    ["first", [measuringService().service, parityService]],
    ["last", [parityService, measuringService().service]],
  ])("with the one whose answers are answered listed %s", (_, services) => {
    const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, services);
    const readParities = async (queryable: Queryable) =>
      (await readRows(await hostOver(queryable).reading(), recordedParities)).map(({ data }) => data.isEven);

    it("commits the answers of both along with a root that is written", async () => {
      const store = new StoreKeepingHeads(new BlobsBackend(memoryDatabase()));
      const queryable = newQueryable(store);
      await hostOver(queryable).write(word("king"));
      expect(store.heads).toHaveLength(1);
      expect(await readLengths(queryable)).toEqual(new Map([["king", 4]]));
      expect(await readParities(queryable)).toEqual([true]);
    });

    it("answers what the store holds and has no answer to, and then what it answered", async () => {
      const queryable = newQueryable();
      await queryable.store.commit([word("king")]);
      await hostOver(queryable).answerHeldRequests();
      expect(await readLengths(queryable)).toEqual(new Map([["king", 4]]));
      expect(await readParities(queryable)).toEqual([true]);
    });
  });
});

describe("a host of a service that answers a request once, given a row that the store holds", () => {
  const entry = encodeObject(dictionaryEntrySchema, { text: "king", translatedWord: word("roi") });
  const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, [translatingService]);
  const readTranslations = async (queryable: Queryable) =>
    (await readRows(await hostOver(queryable).reading(), recordedTranslations)).map(({ data }) => [
      data.word.link,
      data.translatedWord.link,
    ]);

  it("commits the answer along with the request that the row is for", async () => {
    const store = new StoreKeepingHeads(new BlobsBackend(memoryDatabase()));
    const queryable = newQueryable(store);
    await store.commit([entry]);
    store.heads.length = 0;
    await hostOver(queryable).write(word("king"));
    expect(store.heads).toHaveLength(1);
    expect(await readTranslations(queryable)).toEqual([[word("king").link, word("roi").link]]);
  });

  it("refuses a request that no row is held for, and commits nothing", async () => {
    const queryable = newQueryable();
    await queryable.store.commit([entry]);
    const headName = await (await queryable.store.readHead()).readName();
    await expect(hostOver(queryable).write(word("queen"))).rejects.toThrow("the store has no Dictionary Entry for it");
    expect(await (await queryable.store.readHead()).readName()).toBe(headName);
  });

  it("commits a later request where it refused one", async () => {
    const queryable = newQueryable();
    await queryable.store.commit([entry]);
    const host = hostOver(queryable);
    await Promise.allSettled([host.write(word("queen")), host.write(word("king"))]);
    expect(await readTranslations(queryable)).toEqual([[word("king").link, word("roi").link]]);
  });

  it("leaves with no answer a request that the store held before, both when it is opened and when the request is written again", async () => {
    const queryable = newQueryable();
    await queryable.store.commit([word("king"), entry]);
    await hostOver(queryable).answerHeldRequests();
    await hostOver(queryable).write(word("king"));
    expect(await readTranslations(queryable)).toEqual([]);
  });

  it("fails and commits nothing where the store fails to read what the row leads to", async () => {
    const readError = new Error("the disk is gone");
    let isFailing = false;
    const backend = new (class extends BlobsBackend {
      override async get(link: Link<unknown>) {
        if (isFailing && link === word("roi").link) throw readError;
        return super.get(link);
      }
    })(memoryDatabase());
    const queryable = newQueryable(new Store(backend));
    await queryable.store.commit([entry]);
    // why: a reading fills the tables from what the entry leads to, and it is the reading for the answer that is to fail.
    expect(await readTranslations(queryable)).toEqual([]);
    const headName = await (await queryable.store.readHead()).readName();

    isFailing = true;
    await expect(hostOver(queryable).write(word("king"))).rejects.toBe(readError);
    expect(await (await queryable.store.readHead()).readName()).toBe(headName);
  });
});

describe("a host of a service that attempts a request once", () => {
  const posting = encodeObject(postingSchema, { word: word("king") });

  function hostPosting(queryable: Queryable, post: () => Promise<void> = async () => {}, clock: Clock = () => 0) {
    const attempted: Link<unknown>[] = [];
    const service = postingService(async ({ link }) => {
      attempted.push(link);
      await post();
    });
    return { host: new ActionHost(queryable, clock, [service]), attempted };
  }

  const readPosted = async (queryable: Queryable, head = queryable.store.readHead()) =>
    (await readRows(new QueryableSnapshot(queryable, await head), recordedPosted)).map(({ data }) => [
      data.posting.link,
      data.isKnown,
      data.at,
    ]);

  it("commits the request before it makes the attempt, and ends the write once the outcome is committed, at the time that the clock gives then", async () => {
    const queryable = newQueryable();
    const readsMidway: unknown[] = [];
    let now = 1;
    const { host } = hostPosting(
      queryable,
      async () => {
        now = 2;
        readsMidway.push((await queryable.store.get(posting.link))?.link, await readPosted(queryable));
      },
      () => now,
    );
    await host.write(posting);
    expect(readsMidway).toEqual([posting.link, []]);
    expect(await readPosted(queryable)).toEqual([[posting.link, true, 2]]);
  });

  it("attempts once a request that is written twice at one time, and again once it has an outcome", async () => {
    const queryable = newQueryable();
    const { host, attempted } = hostPosting(queryable);
    await Promise.all([host.write(posting), host.write(posting)]);
    await host.write(posting);
    expect(attempted).toEqual([posting.link]);
    expect(await readPosted(queryable)).toEqual([[posting.link, true, 0]]);
  });

  it("attempts nothing for a request that the store holds where a service gives it again as an answer", async () => {
    const queryable = newQueryable();
    const attempted: Link<unknown>[] = [];
    const repostingService = recomputableService(heldBlobs.rowsOf(dictionaryEntrySchema), async () => posting);
    const host = new ActionHost(queryable, () => 0, [
      repostingService,
      postingService(async ({ link }) => void attempted.push(link)),
    ]);
    await host.write(encodeObject(dictionaryEntrySchema, { text: "king", translatedWord: word("roi") }));
    expect(attempted).toEqual([posting.link]);
    await host.write(encodeObject(dictionaryEntrySchema, { text: "king", translatedWord: word("rey") }));
    expect(attempted).toEqual([posting.link]);
    expect(await readPosted(queryable)).toEqual([[posting.link, true, 0]]);
  });

  it("ends the write of a request that is held before the attempt that another write started has an outcome", async () => {
    const queryable = newQueryable();
    const answer = Promise.withResolvers<void>();
    const { host, attempted } = hostPosting(queryable, () => answer.promise);
    const firstWrite = host.write(posting);
    await host.write(posting);
    expect(await readPosted(queryable)).toEqual([]);
    answer.resolve();
    await firstWrite;
    expect(attempted).toEqual([posting.link]);
    expect(await readPosted(queryable)).toEqual([[posting.link, true, 0]]);
  });

  it("ends with the failure of one attempt only once the outcome of every other is committed", async () => {
    const queryable = newQueryable();
    const nextPosting = encodeObject(postingSchema, { word: word("queen") });
    const answer = Promise.withResolvers<void>();
    const failure = new Error("the attempt threw");
    const service = postingService(async ({ link }) => {
      if (link === posting.link) throw failure;
      await answer.promise;
    });
    const host = new ActionHost(queryable, () => 0, [service]);
    const requestBoth = actionOver(schema("Post Both", {}), schema("Posted Both", {}), async () => ({
      result: {},
      roots: [posting, nextPosting],
    }));
    let hasEnded = false;
    const ending = host.perform(requestBoth, encodeObject(requestBoth.requestSchema, {})).finally(() => {
      hasEnded = true;
    });
    const rejection = expect(ending).rejects.toBe(failure);
    await expect.poll(() => queryable.store.get(nextPosting.link)).toBeDefined();
    await host.write(word("ace"));
    expect(hasEnded).toBe(false);
    answer.resolve();
    await rejection;
    expect(await readPosted(queryable)).toEqual([[nextPosting.link, true, 0]]);
  });

  it("attempts a request that comes after the outcome of another for the same", async () => {
    const queryable = newQueryable();
    const { host, attempted } = hostPosting(queryable);
    await host.write(posting);
    const [posted] = await readRows(await host.reading(), recordedPosted);
    assert.exists(posted);
    const nextPosting = encodeObject(postingSchema, { word: word("king"), after: posted });
    await host.write(nextPosting);
    expect(attempted).toEqual([posting.link, nextPosting.link]);
  });

  it("commits what is written while an attempt is under way", async () => {
    const queryable = newQueryable();
    const answer = Promise.withResolvers<void>();
    const { host } = hostPosting(queryable, () => answer.promise);
    const write = host.write(posting);
    await host.write(word("queen"));
    expect(await queryable.store.get(word("queen").link)).toBeDefined();
    expect(await readPosted(queryable)).toEqual([]);
    answer.resolve();
    await write;
    expect(await readPosted(queryable)).toEqual([[posting.link, true, 0]]);
  });

  it("attempts nothing where the request fails to be committed", async () => {
    const backend = new (class extends BlobsBackend {
      override put(): Promise<void> {
        return Promise.reject(new Error("the disk is full"));
      }
    })(memoryDatabase());
    const { host, attempted } = hostPosting(newQueryable(new Store(backend)));
    await expect(host.write(posting)).rejects.toThrow("the disk is full");
    expect(attempted).toEqual([]);
  });

  it("records of a request with no outcome, when the store is opened, that what came of it is not known, and attempts it neither then nor when it is written again", async () => {
    const queryable = newQueryable();
    void hostPosting(queryable, () => new Promise(() => {})).host.write(posting);
    await expect.poll(() => queryable.store.get(posting.link)).toBeDefined();

    const { host, attempted } = hostPosting(queryable, undefined, () => 5);
    await host.answerHeldRequests();
    expect(await readPosted(queryable)).toEqual([[posting.link, false, 5]]);
    await host.write(posting);
    await host.answerHeldRequests();
    expect(attempted).toEqual([]);
    expect(await readPosted(queryable)).toEqual([[posting.link, false, 5]]);
  });
});
