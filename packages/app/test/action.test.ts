import { ed25519, identityKit } from "@estoc/identity";
import { generateKey } from "@estoc/keyring";
import {
  DataObject,
  DecodedObject,
  ExtendedScope,
  emptyScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  Reference,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { schema } from "@estoc/schema";
import { actionOver, Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { Client, listedAction, Runtime, recordedStatementSchema } from "../src/index.ts";
import {
  annotate,
  annotatedSchema,
  appListing,
  backendFailingFirstRead,
  channelEnds,
  clientOf,
  emptyQueryable,
  image,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  readStoreObject,
  tellTime,
  writeThenFail,
} from "./fixtures.ts";

const { secretKeys } = identityKit;

describe("a client of a runtime that is given actions", () => {
  it("lists them in the order given, each by the schemas of its request and its result and of what its fields take", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(annotate), listedAction(generateKey)]));
    const actions = await client.actions();
    expect(
      actions.map(({ requestSchema, resultSchema, targets }) => ({
        request: requestSchema.link,
        result: resultSchema.link,
        targets: targets.map(({ field, schema }) => [field, schema.link]),
      })),
    ).toEqual([
      { request: annotate.requestSchema.link, result: annotatedSchema.link, targets: [["note", noteSchema.link]] },
      { request: generateKey.requestSchema.link, result: generateKey.resultSchema.link, targets: [] },
    ]);
  });

  it("lists none where the runtime is given none", async () => {
    expect(await clientOf(emptyQueryable()).actions()).toEqual([]);
  });

  it("is given the schemas of their requests and results and of what their fields take, though the store does not hold them", async () => {
    const queryable = emptyQueryable();
    const [action] = await clientOf(queryable, appListing([], [listedAction(annotate)])).actions();
    assert.exists(action);
    const { requestSchema, resultSchema, targets } = action;
    expect([requestSchema, resultSchema, ...targets.map(({ schema }) => schema)].map(({ fields }) => fields)).toEqual(
      [annotate.requestSchema, annotatedSchema, noteSchema].map(({ fields }) => fields),
    );
    for (const shownSchema of [annotate.requestSchema, annotatedSchema, noteSchema])
      expect(await queryable.store.get(shownSchema.link)).toBeUndefined();
  });

  it("performs the action that the schema of a request names, and reads its result and what it committed", async () => {
    const queryable = emptyQueryable();
    const client = clientOf(queryable, appListing([], [listedAction(annotate), listedAction(generateKey)]));
    const request = encodeObject(generateKey.requestSchema, { scheme: ed25519.name });

    const { result, commits } = await client.performEncoded(request);
    const { key } = new DataObject(result, generateKey.resultSchema).data;
    expect(commits).toHaveLength(1);
    const [secretKey] = commits;
    assert.exists(secretKey);
    expect((await readStoreObject(client, secretKey, secretKeys.schema)).data.key.link).toBe(key.link);
    const records = await (await client.snapshot()).page("Records", 0, 10);
    expect(records.rows.map((row) => new DataObject(row, recordedStatementSchema).data.statement.link)).toEqual(
      commits,
    );
    expect(await queryable.store.get(request.link)).toBeUndefined();
    expect(await queryable.store.get(result.link)).toBeUndefined();
  });

  it("performs an action on the objects that the links of its request are to", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const request = encodeObject(annotate.requestSchema, { note: Reference.fromBlob(note), text: "seen" });

    const { result, commits } = await client.performEncoded(request);
    const { annotation } = new DataObject(result, annotatedSchema).data;
    expect(commits).toEqual([annotation.link]);
    expect((await readStoreObject(client, annotation.link, noteSchema)).data).toEqual({
      text: "seen",
      image: Reference.fromBlob(note),
    });
  });

  it("performs the action it is given on a request of that action, and reads its result as an object", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const { result, commits } = await client.perform(annotate, { note: Reference.fromBlob(note), text: "seen" });
    expect(result.schema.link).toBe(annotatedSchema.link);
    expect(commits).toEqual([result.data.annotation.link]);
    expect((await readStoreObject(client, result.data.annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("is refused an action that the runtime was not given", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(annotate)]));
    await expect(client.perform(generateKey, { scheme: ed25519.name })).rejects.toThrow(
      `no action takes a request written to ${generateKey.requestSchema.link}`,
    );
  });

  it("performs an action in the environment it is bound to", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(tellTime.boundTo({ clock: () => 9_000 }))]));
    const { result, commits } = await client.performEncoded(encodeObject(tellTime.requestSchema, {}));
    expect(new DataObject(result, tellTime.resultSchema).data).toEqual({ at: 9_000 });
    expect(commits).toEqual([]);
  });

  it("is told why an action failed, and reads what the action wrote before it did", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(writeThenFail)]));
    const request = encodeObject(writeThenFail.requestSchema, {});
    await expect(client.performEncoded(request)).rejects.toThrow("the action failed after it wrote");
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("is refused a request whose link is to an object of another schema than its field takes, and nothing is written", async () => {
    const queryable = await queryableOfNote();
    const client = clientOf(queryable, appListing([], [listedAction(annotate)]));
    // why: a page writes a request with no types in hand, so a link of it can be to anything.
    const requestSchema: SchemaObject = annotate.requestSchema;
    const request = encodeObject(requestSchema, { note: Reference.fromBlob<unknown>(noteSchema), text: "seen" });
    await expect(client.performEncoded(request)).rejects.toThrow(`not to ${noteSchema.link}`);
    expect((await client.snapshot()).revision).toBe(1);
  });

  it("is refused a request whose data its schema refuses, and nothing is recorded", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(generateKey)]));
    const { requestSchema } = generateKey;
    const blob = new DecodedObject(objectFormat.encode(new ObjectValue(requestSchema.link, { scheme: 25519 })));
    const request = new TaggedObject(blob, new ExtendedScope(emptyScope, [requestSchema, schemaRoot]));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a caller outside TypeScript can send data that the action's schema refuses.
    await expect(client.performEncoded(request as DataObject)).rejects.toThrow('["scheme"]: not a string');
    expect((await (await client.snapshot()).page("Records", 0, 10)).rowCount).toBe(0);
  });

  it("is refused a request written to a schema that no action takes", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    await expect(client.performEncoded(note)).rejects.toThrow(
      `no action takes a request written to ${noteSchema.link}`,
    );
  });

  it("is refused a request that is not an object, and is answered after it", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(annotate)]));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a caller outside TypeScript can send a blob that is no object.
    await expect(client.performEncoded(image as DataObject)).rejects.toThrow();
    expect(await client.actions()).toHaveLength(1);
  });
});

describe("a listed action", () => {
  it("is not performed on a request written to another schema", async () => {
    const queryable = emptyQueryable();
    const performed = listedAction(writeThenFail).perform(new Tasks(queryable, Date.now), note);
    await expect(performed).rejects.toThrow(`not to ${writeThenFail.requestSchema.link}`);
    expect((await queryable.store.snapshot()).revision).toBe(0);
  });
});

describe("a runtime", () => {
  it("is done with a channel on which an action failed at the read of one of two objects it committed with no read of the other left unfinished", async () => {
    const { backend, failFirstReadAmong, unfinishedReadCount } = backendFailingFirstRead();
    const notes = ["first", "second"].map((text) => encodeObject(noteSchema, { text }));
    const writeNotes = actionOver(schema("Write Notes", {}), schema("Nothing", {}), async (_, tasks) => {
      await tasks.run({ outcomeAt: async () => ({ output: undefined, batch: { roots: notes } }) });
      failFirstReadAmong(notes.map(({ link }) => link));
      return {};
    });
    const [near, far] = channelEnds();
    const service = new Runtime(emptyQueryable(backend), appListing([], [listedAction(writeNotes)])).serve(far);

    await expect(new Client(near).perform(writeNotes, {})).rejects.toThrow("the store failed to read");
    near.close();
    await service;
    expect(unfinishedReadCount()).toBe(0);
  });

  it("is not made with two actions that take requests of one schema", () => {
    const actions = [listedAction(annotate), listedAction(annotate)];
    expect(() => new Runtime(emptyQueryable(), appListing([], actions))).toThrow(
      `two actions take a request written to ${annotate.requestSchema.link}`,
    );
  });
});
