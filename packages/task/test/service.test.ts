import { DataObject, encodeObject } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot, roots, rowType } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ActionHost, actionOver, serviceOver, writtenObjectsOf } from "../src/index.ts";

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

/** why: it notes each word it is asked of, so that a test tells one answered again from one not asked again. */
function measuringService() {
  const askedTexts: string[] = [];
  const service = serviceOver(unmeasuredWords, async (word) => {
    askedTexts.push(word.data.text);
    if (word.data.text === "") throw new Error("the word is empty");
    return encodeObject(lengthSchema, { word, length: word.data.text.length });
  });
  return { service, askedTexts };
}

const newQueryable = (): Queryable =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase());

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

  it("commits the roots of an action, and the answers to the other requests, where the service throws on one", async () => {
    const queryable = newQueryable();
    const host = new ActionHost(queryable, () => 0, [measuringService().service]);
    await host.perform(write, requestToWrite("", "king"));
    expect(await queryable.store.get(word("").link)).toBeDefined();
    expect(await readLengths(queryable)).toEqual(new Map([["king", 4]]));
  });

  it("answers what the store holds and has no answer to, and does not ask of the rest again", async () => {
    const queryable = newQueryable();
    await new ActionHost(queryable, () => 0, [measuringService().service]).perform(write, requestToWrite("ace", ""));
    await queryable.store.commit({ roots: [word("queen")], at: 0 });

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
