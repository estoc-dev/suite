import { DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot, roots, rowType } from "@estoc/query";
import { boolean, integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type Snapshot, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ActionHost, actionOver, serviceOver, serviceWithHeldRow, writtenObjectsOf } from "../src/index.ts";

const wordSchema = schema("Word", { text: string() });
const lengthSchema = schema("Length", { word: link<DataObject<typeof wordSchema>>(), length: integer() });
const word = (text: string) => encodeObject(wordSchema, { text });

const recordedLengths = roots.rowsOf(lengthSchema);
const wordLinks = heldBlobs.rowsOf(wordSchema).linkRows();
const unmeasuredWords = wordLinks
  .rowsLeftJoinedWhere(recordedLengths, (sides) => [sides.same("link", "word")])
  .rowsLacking("right")
  .collectionLinkedAt("left", wordLinks.memberType)
  .collectionLinkedAt("link", rowType(wordSchema));

function measuringService() {
  const askedTexts: string[] = [];
  const service = serviceOver(unmeasuredWords, async (word) => {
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
const lengthLinks = heldBlobs.rowsOf(lengthSchema).linkRows();
const lengthsWithoutParity = lengthLinks
  .rowsLeftJoinedWhere(recordedParities, (sides) => [sides.same("link", "length")])
  .rowsLacking("right")
  .collectionLinkedAt("left", lengthLinks.memberType)
  .collectionLinkedAt("link", rowType(lengthSchema));

const parityService = serviceOver(lengthsWithoutParity, async (length) =>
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
const rootWordLinks = roots.rowsOf(wordSchema).linkRows();
const untranslatedWords = rootWordLinks
  .rowsLeftJoinedWhere(recordedTranslations, (sides) => [sides.same("link", "word")])
  .rowsLacking("right")
  .collectionLinkedAt("left", rootWordLinks.memberType)
  .collectionLinkedAt("link", rowType(wordSchema));

const translatingService = serviceWithHeldRow(
  untranslatedWords,
  (word) => roots.rowsOf(dictionaryEntrySchema).rowsWhere("text", word.data.text),
  async (word, entry) =>
    encodeObject(translationSchema, {
      word,
      translatedWord: await entry.readLinkedBlob(entry.data.translatedWord.link),
    }),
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

describe("a host of a service that is given a row that the store holds", () => {
  const entry = encodeObject(dictionaryEntrySchema, { text: "king", translatedWord: word("roi") });
  const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, [translatingService]);
  const readTranslations = async (queryable: Queryable) =>
    (await readRows(await hostOver(queryable).reading(), recordedTranslations)).map(({ data }) => [
      data.word.link,
      data.translatedWord.link,
    ]);

  it("commits the answer along with the request that the row is for, and none to another request", async () => {
    const store = new StoreKeepingHeads(new BlobsBackend(memoryDatabase()));
    const queryable = newQueryable(store);
    await store.commit([entry]);
    store.heads.length = 0;
    await hostOver(queryable).write(word("king"));
    await hostOver(queryable).write(word("queen"));
    expect(store.heads).toHaveLength(2);
    expect(await readTranslations(queryable)).toEqual([[word("king").link, word("roi").link]]);
  });

  it("commits a request that no row is held for, and answers it when asked for what is held once one is", async () => {
    const queryable = newQueryable();
    await hostOver(queryable).write(word("king"));
    expect(await queryable.store.get(word("king").link)).toBeDefined();
    await hostOver(queryable).write(entry);
    expect(await readTranslations(queryable)).toEqual([]);
    await hostOver(queryable).answerHeldRequests();
    expect(await readTranslations(queryable)).toEqual([[word("king").link, word("roi").link]]);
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
    await hostOver(queryable).write(word("queen"));
    const headName = await (await queryable.store.readHead()).readName();

    isFailing = true;
    await expect(hostOver(queryable).write(word("king"))).rejects.toBe(readError);
    expect(await (await queryable.store.readHead()).readName()).toBe(headName);
  });
});
