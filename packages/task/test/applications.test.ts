import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  DataObject,
  encodeObject,
  Reference,
  type SchemaObject,
  schemaRoot,
} from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { recordedWrittenObjects, writtenObjectsOf } from "../src/index.ts";

const noteSchema = schema("Note", { text: string() });
const replySchema = schema("Reply", { text: string(), inReplyTo: link() });
const receivedSchema = schema("Received", { bundle: link() });
const contactSchema = schema("Contact", { name: string() });

const schemas = [noteSchema, replySchema, contactSchema, schemaRoot];
const newQueryable = () =>
  new TableQueryable(newRecordStore(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());

async function recordsOf<F extends SchemaObject>(queryable: Queryable, schema: F): Promise<DataObject<F>[]> {
  const statements: DataObject<F>[] = [];
  for (const link of await statementLinksIn(queryable)) {
    const statement = await (await queryable.store.snapshot()).readObject(link);
    if (statement.type === schema.link) statements.push(new DataObject(statement, schema));
  }
  return statements;
}

async function receive(queryable: Queryable, file: Uint8Array) {
  const root = await decodeBundle(file).readRootOver((await queryable.store.snapshot()).scope);
  const receivedStatement = encodeObject(receivedSchema, { bundle: Reference.fromBlob(root) });
  await queryable.store.commit({ roots: [receivedStatement] });
  return receivedStatement;
}

const replyTo = (object: Blob, text: string) =>
  encodeObject(replySchema, { text, inReplyTo: Reference.fromBlob(object) });

describe("a reply", () => {
  it("travels as a bundle of its closure, and is read where it arrives through the record written on receiving it", async () => {
    const aliceQueryable = newQueryable();
    const note = encodeObject(noteSchema, { text: "hello" });
    const reply = replyTo(note, "hello yourself");
    await wrappedStoreOf(aliceQueryable.store).commit({ roots: [reply] });
    const snapshot = await aliceQueryable.store.snapshot();
    const file = encodeBundle(
      reply.link,
      (await Closure.readFrom(await snapshot.readObject(reply.link))).blobs.values(),
    );

    const bob = newQueryable();
    const receivedStatement = await receive(bob, file);

    const [readStatement, ...others] = await recordsOf(bob, receivedSchema);
    assert.exists(readStatement);
    expect(readStatement.link).toBe(receivedStatement.link);
    expect(others).toEqual([]);
    const readReply = new DataObject(
      await (await bob.store.snapshot()).readObject(readStatement.data.bundle.link),
      replySchema,
    );
    expect(readReply.data.text).toBe("hello yourself");
    expect(
      new DataObject(await (await bob.store.snapshot()).readObject(readReply.data.inReplyTo.link), noteSchema).data
        .text,
    ).toBe("hello");
  });
});

describe("a bundle that leaves out a blob in its objects' closures", () => {
  it("is refused, and no record is written of it", async () => {
    const bob = newQueryable();
    const note = encodeObject(noteSchema, { text: "hi Bob" });
    const reply = replyTo(note, "and hi again");
    const file = encodeBundle(reply.link, [reply, ...schemas]);
    await expect(receive(bob, file)).rejects.toThrow(new AbsentLinkedBlob(reply.link, note.link));
    expect(await bob.store.get(reply.link)).toBeUndefined();
    expect(await recordsOf(bob, receivedSchema)).toEqual([]);
  });
});

describe("an object slipped into a bundle", () => {
  it("is not kept when it is outside the closure of the bundle's root", async () => {
    const bob = newQueryable();
    const note = encodeObject(noteSchema, { text: "hi Bob" });
    const reply = replyTo(note, "and hi again");
    const slippedContact = encodeObject(contactSchema, { name: "Mallory, a friend of Bob's" });
    await receive(bob, encodeBundle(reply.link, [reply, note, slippedContact, ...schemas]));
    expect(await bob.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await bob.store.get(slippedContact.link)).toBeUndefined();
  });

  it("is not among what the receiver recorded when it is in the closure of the bundle's root, though it is of a schema the receiver writes", async () => {
    const writtenContacts = rowsOverObjects(
      recordedWrittenObjects.blobsLinkedAt("object"),
      contactSchema,
      contactSchema,
      ({ data }) => [data],
    );
    const bob = newQueryable();
    const contact = encodeObject(contactSchema, { name: "Alice" });
    await wrappedStoreOf(bob.store).commit({ roots: [contact] });
    await bob.store.commit({ roots: writtenObjectsOf([contact], Date.now()) });

    const slippedContact = encodeObject(contactSchema, { name: "Mallory, a friend of Bob's" });
    const reply = replyTo(slippedContact, "a friend of yours");
    await receive(bob, encodeBundle(reply.link, [reply, slippedContact, ...schemas]));

    expect(
      new DataObject(await (await bob.store.snapshot()).readObject(slippedContact.link), contactSchema).data.name,
    ).toBe("Mallory, a friend of Bob's");
    const names: string[] = [];
    for (const { data } of await new QueryableSnapshot(bob, await bob.store.snapshot()).rowsInOrderOf(
      writtenContacts.orderedBy(ascending("name")),
    ))
      names.push(data.name);
    expect(names).toEqual(["Alice"]);
  });
});
