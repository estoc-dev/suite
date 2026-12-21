import { Caller } from "@estoc/channel";
import { ed25519, identityKit } from "@estoc/identity";
import { generateKey } from "@estoc/keyring";
import {
  AbsentBlob,
  Blob,
  DataObject,
  encodeObject,
  LinkValue,
  ObjectValue,
  objectFormat,
  readObject,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { assert, describe, expect, it } from "vitest";
import { performCall } from "../src/calls.ts";
import { listedAction, Runtime, recordedStatementSchema } from "../src/index.ts";
import {
  annotate,
  annotatedSchema,
  appListing,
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
    const { key } = new DataObject(new TaggedObject(result), generateKey.resultSchema).data;
    expect(commits).toHaveLength(1);
    const [secretKey] = commits;
    assert.exists(secretKey);
    expect((await readStoreObject(client, secretKey, secretKeys.schema)).data.key.link).toBe(key.link);
    const records = await client.page("Records", 0, 10);
    expect(
      records.rows.map((row) => new DataObject(new TaggedObject(row), recordedStatementSchema).data.statement.link),
    ).toEqual(commits);
    expect(await queryable.store.get(request.link)).toBeUndefined();
    expect(await queryable.store.get(result.link)).toBeUndefined();
  });

  it("performs an action on the objects that the links of its request are to", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const request = encodeObject(annotate.requestSchema, { note: new LinkValue(note.link), text: "seen" });

    const { result, commits } = await client.performEncoded(request);
    const { annotation } = new DataObject(new TaggedObject(result), annotatedSchema).data;
    expect(commits).toEqual([annotation.link]);
    expect((await readStoreObject(client, annotation.link, noteSchema)).data).toEqual({
      text: "seen",
      image: new LinkValue(note.link),
    });
  });

  it("performs the action it is given on a request of that action, and reads its result as an object", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const { result, commits } = await client.perform(annotate, { note: new LinkValue(note.link), text: "seen" });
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

  it("performs an action in the environment it was listed with", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(tellTime, { clock: () => 9_000 })]));
    const { result, commits } = await client.performEncoded(encodeObject(tellTime.requestSchema, {}));
    expect(new DataObject(new TaggedObject(result), tellTime.resultSchema).data).toEqual({ at: 9_000 });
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
    const request = encodeObject(requestSchema, { note: new LinkValue<unknown>(noteSchema.link), text: "seen" });
    await expect(client.performEncoded(request)).rejects.toThrow(`not to ${noteSchema.link}`);
    expect((await client.page("Blobs", 0, 10)).revision).toBe(1);
  });

  it("is refused a request whose data its schema refuses, and nothing is recorded", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(generateKey)]));
    const request = new Blob(objectFormat.encode(new ObjectValue(generateKey.requestSchema.link, { scheme: 25519 })));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a caller outside TypeScript can send a blob that is no object of the action's schema.
    await expect(client.performEncoded(request as DataObject)).rejects.toThrow();
    expect((await client.page("Records", 0, 10)).rowCount).toBe(0);
  });

  it("is refused a request written to a schema that no action takes", async () => {
    const client = clientOf(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    await expect(client.performEncoded(note)).rejects.toThrow(
      `no action takes a request written to ${noteSchema.link}`,
    );
  });

  it("has a request performed that it links to by a link alone where the store holds it, and is refused one that the store does not hold", async () => {
    const queryable = await queryableOfNote();
    const request = encodeObject(annotate.requestSchema, { note: new LinkValue(note.link), text: "seen" });
    const [near, far] = channelEnds();
    new Runtime(queryable, appListing([], [listedAction(annotate)])).serve(far);
    const caller = new Caller(near);
    const { revision } = await queryable.store.snapshot();
    await expect(caller.call(performCall, { request: new LinkValue(request.link) })).rejects.toThrow(
      new AbsentBlob(request.link).message,
    );
    expect((await queryable.store.snapshot()).revision).toBe(revision);

    await queryable.store.commit({ roots: [request] });
    const { data } = await caller.call(performCall, { request: new LinkValue(request.link) });
    const [annotation] = data.commits;
    assert.exists(annotation);
    expect((await readObject(queryable.store, annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("is refused a request that is not an object, and is answered after it", async () => {
    const client = clientOf(emptyQueryable(), appListing([], [listedAction(annotate)]));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a caller outside TypeScript can send a blob that is no object.
    await expect(client.performEncoded(image as DataObject)).rejects.toThrow();
    expect(await client.actions()).toHaveLength(1);
  });
});

describe("a runtime", () => {
  it("is not made with two actions that take requests of one schema", () => {
    const actions = [listedAction(annotate), listedAction(annotate)];
    expect(() => new Runtime(emptyQueryable(), appListing([], actions))).toThrow(
      `two actions take a request written to ${annotate.requestSchema.link}`,
    );
  });
});
