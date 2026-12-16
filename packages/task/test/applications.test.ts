import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type DataObject,
  encodeObject,
  type Link,
  LinkValue,
  readObject,
  readObjectNaming,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { assert, describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { recordedWrittenObjects, writtenObjectsOf } from "../src/index.ts";

const noteSchema = schema("Note", { text: string() });
const replySchema = schema("Reply", { text: string(), inReplyTo: link() });
const receivedSchema = schema("Received", { bundle: link<never>() });
const contactSchema = schema("Contact", { name: string() });

const schemas = [noteSchema, replySchema, receivedSchema, contactSchema].flatMap(({ blobs }) => blobs);
const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());

async function recordsOf<F extends ValueMap>(queryable: Queryable, schema: SchemaObject<F>): Promise<DataObject<F>[]> {
  const statements: DataObject<F>[] = [];
  for (const link of await recordedStatementsIn(queryable)) {
    const statement = await readObjectNaming(queryable.store, link, schema);
    if (statement !== undefined) statements.push(statement);
  }
  return statements;
}

async function receive(queryable: Queryable, file: Uint8Array) {
  const bundle = decodeBundle(file);
  await queryable.store.commit({ roots: [bundle.link], blobs: [...schemas, ...bundle.blobs()] });
  const receivedStatement = encodeObject(receivedSchema, { bundle: new LinkValue(bundle.link) });
  await queryable.store.commit({
    statements: [receivedStatement.link],
    blobs: [receivedStatement, ...receivedSchema.blobs],
  });
  return receivedStatement;
}

const replyTo = (object: { readonly link: Link<unknown> }, text: string) =>
  encodeObject(replySchema, { text, inReplyTo: new LinkValue(object.link) });

describe("a reply", () => {
  it("travels as a bundle of its closure, and is read where it arrives through the record written on receiving it", async () => {
    const aliceQueryable = newQueryable();
    const note = encodeObject(noteSchema, { text: "hello" });
    const reply = replyTo(note, "hello yourself");
    await aliceQueryable.store.commit({ roots: [reply.link], blobs: [note, reply, ...schemas] });
    const file = encodeBundle(reply.link, (await aliceQueryable.store.closure(reply.link)).blobs.values());

    const bob = newQueryable();
    const receivedStatement = await receive(bob, file);

    const [readStatement, ...others] = await recordsOf(bob, receivedSchema);
    assert.exists(readStatement);
    expect(readStatement.link).toBe(receivedStatement.link);
    expect(others).toEqual([]);
    const readReply = await readObject(bob.store, readStatement.data.bundle.link, replySchema);
    expect(readReply.data.text).toBe("hello yourself");
    expect((await readObject(bob.store, readReply.data.inReplyTo.link, noteSchema)).data.text).toBe("hello");
  });
});

describe("a bundle that leaves out a blob in its objects' closures", () => {
  it("is refused, and no record is written of it", async () => {
    const bob = newQueryable();
    const note = encodeObject(noteSchema, { text: "hi Bob" });
    const reply = replyTo(note, "and hi again");
    const file = encodeBundle(reply.link, [reply]);
    await expect(receive(bob, file)).rejects.toThrow(`${reply.link} links to ${note.link}`);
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
    await receive(bob, encodeBundle(reply.link, [reply, note, slippedContact]));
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
    await bob.store.commit({ roots: [contact.link], blobs: [contact, ...schemas] });
    await bob.store.commit(writtenObjectsOf([contact.link], Date.now()));

    const slippedContact = encodeObject(contactSchema, { name: "Mallory, a friend of Bob's" });
    const reply = replyTo(slippedContact, "a friend of yours");
    await receive(bob, encodeBundle(reply.link, [reply, slippedContact]));

    expect((await readObject(bob.store, slippedContact.link, contactSchema)).data.name).toBe(
      "Mallory, a friend of Bob's",
    );
    const names: string[] = [];
    for (const { data } of await new QueryableSnapshot(bob, await bob.store.snapshot()).rowsInOrderOf(
      writtenContacts.orderedBy(ascending("name")),
    ))
      names.push(data.name);
    expect(names).toEqual(["Alice"]);
  });
});
