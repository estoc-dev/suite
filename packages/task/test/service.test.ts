import { DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot, roots, rowType } from "@estoc/query";
import { boolean, integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type Snapshot, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ActionHost, actionOver, commitServiceOver, headServiceOver, writtenObjectsOf } from "../src/index.ts";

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

function measuringService(serviceOver = commitServiceOver) {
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

const parityService = commitServiceOver(lengthsWithoutParity, async (length) =>
  encodeObject(parityOfLengthSchema, { length, isEven: length.data.length % 2 === 0 }),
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

describe("a host of a service that answers in the commit", () => {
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

function queryableKeepingHeads(): { queryable: Queryable; heads: Snapshot[] } {
  const heads: Snapshot[] = [];
  const store = new (class extends Store {
    override async commit(roots: Iterable<TaggedObject>) {
      await super.commit(roots);
      heads.push(await this.readHead());
    }
  })(new BlobsBackend(memoryDatabase()));
  return { queryable: newQueryable(store), heads };
}

describe("a host of a service that answers over the head", () => {
  const hostOver = (queryable: Queryable) =>
    new ActionHost(queryable, () => 0, [measuringService(headServiceOver).service, parityService]);

  const readParities = async (queryable: Queryable, head: Snapshot) =>
    (await readRows(new QueryableSnapshot(queryable, head), recordedParities)).map(({ data }) => data.isEven);

  it.each([
    ["a root that is written", (host: ActionHost) => host.write(word("king"))],
    [
      "the roots of an action",
      async (host: ActionHost) => void (await host.perform(write, requestToWrite("king", ""))),
    ],
  ])(
    "commits %s and then the answer, and along with the answer what is answered to it in the commit",
    async (_, commitAt) => {
      const { queryable, heads } = queryableKeepingHeads();
      await commitAt(hostOver(queryable));
      const [firstHead, secondHead, ...others] = heads;
      assert.exists(firstHead);
      assert.exists(secondHead);
      expect(others).toEqual([]);
      expect(await firstHead.get(word("king").link)).toBeDefined();
      expect(await readLengths(queryable, Promise.resolve(firstHead))).toEqual(new Map());
      expect(await readLengths(queryable, Promise.resolve(secondHead))).toEqual(new Map([["king", 4]]));
      expect(await readParities(queryable, secondHead)).toEqual([true]);
    },
  );

  it("commits no more than the roots where there is nothing to answer", async () => {
    const { queryable, heads } = queryableKeepingHeads();
    const host = hostOver(queryable);
    await host.write(word("king"));
    heads.length = 0;
    await host.write(word("king"));
    expect(heads).toHaveLength(1);
  });

  it("answers after a commit what the store held before it with no answer, and does not ask of the rest again", async () => {
    const queryable = newQueryable();
    await queryable.store.commit([word("ace")]);
    const { service, askedTexts } = measuringService(headServiceOver);
    const host = new ActionHost(queryable, () => 0, [service]);
    await host.write(word("king"));
    await host.write(word("queen"));
    expect(askedTexts.slice(0, 2).sort()).toEqual(["ace", "king"]);
    expect(askedTexts.slice(2)).toEqual(["queen"]);
  });

  it("answers what the store holds and has no answer to where the host is asked to", async () => {
    const queryable = newQueryable();
    await queryable.store.commit([word("king")]);
    await hostOver(queryable).answerHeldRequests();
    expect(await readLengths(queryable)).toEqual(new Map([["king", 4]]));
    expect(await readParities(queryable, await queryable.store.readHead())).toEqual([true]);
  });
});
