import { mkdirSync, writeFileSync } from "node:fs";
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  Blob,
  Closure,
  ClosureSource,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  schemaRoot,
  setOf,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";

const directory = new URL("../samples/", import.meta.url);

const noteSchema = schema("Note", {
  text: string(),
  at: integer(),
  isDraft: boolean(),
  key: bytes(),
  replies: array(link()),
  tags: set(string()),
  photo: optional(link()),
  summary: optional(string()),
});
const encodeUncheckedObject = (schema: Link<unknown>, data: ValueMap) =>
  new Blob(objectFormat.encode(new ObjectValue(schema, data)));
const photo = new Blob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, {
  text: "a reply",
  at: 1763078400001,
  isDraft: true,
  key: Uint8Array.of(),
  replies: [],
  tags: setOf([]),
});
const note = encodeObject(noteSchema, {
  text: 'a note\nof two lines, with a <b>tag</b> and a "quote"',
  at: 1763078400000,
  isDraft: false,
  key: Uint8Array.from({ length: 32 }, (_, index) => index * 7),
  replies: [Reference.fromBlob(reply)],
  tags: setOf(["second", "first", "third"]),
  photo: Reference.fromBlob(photo),
});
const cutReply = new Blob(reply.bytes.slice(0, -1));
const noteWithCutReply = encodeObject(noteSchema, {
  text: "a note whose reply is cut short",
  at: 1763078400002,
  isDraft: false,
  key: Uint8Array.of(),
  replies: [Reference.fromBlob(cutReply)],
  tags: setOf([]),
});
const misfit = encodeUncheckedObject(noteSchema.link, {
  text: 7,
  replies: [Reference.fromBlob(reply), "a reply", [Reference.fromBlob(reply)]],
  tags: ["second", "first", "first"],
  title: "Hello",
});
const pathSchema = schema("Paths", { a: array(string()), "a/0": string(), label: string(), "label: detail": string() });
const misfitWithPathNames = encodeUncheckedObject(pathSchema.link, {
  a: ["a string"],
  "a/0": 7,
  label: "a string",
  "label: detail": 8,
});
const misfitSchema = encodeUncheckedObject(schemaRoot.link, {
  title: "Float",
  fields: { value: { type: "float" }, tags: { type: "array" }, text: "string" },
});
const writtenToNote = encodeUncheckedObject(note.link, { text: "written to a note, which is not a schema" });
const body = encodeMarkdownBody(
  [
    "## A heading",
    "",
    "A paragraph with *emphasis*, `code`, a [link](https://estoc.dev) and <b>a tag</b>.",
    "",
    "- one item",
    "- another, with an image the page does not load: ![a diagram](https://estoc.dev/diagram.png)",
    "",
    "> A quote.",
    "",
    "```ts",
    "const a = 1 < 2;",
    "```",
    "",
  ].join("\n"),
);
const misfitBody = encodeUncheckedObject(markdownBodySchema.link, { text: 7 });
const post = encodeObject(postSchema, {
  title: "A post",
  description: "What a post links to.",
  publishedOn: "2026-10-20",
  body: Reference.fromBlob(body),
});
const postWithMisfitBody = encodeObject(postSchema, {
  title: "A post whose body does not fit its schema",
  publishedOn: "2026-10-21",
  body: Reference.fromBlob(
    new Closure(new TaggedObject(misfitBody, new ClosureSource([], [])), [markdownBodySchema, schemaRoot]).root,
  ),
});
const postWithNoteBody = encodeObject(postSchema, {
  title: "A post whose body is a note, which the page does not read",
  publishedOn: "2026-10-22",
  body: Reference.fromBlob(note),
});

const { identities, signatures, signedIdentities } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const identity = identities.encode(root.publicKey, { agents: [agent.publicKey], at: 1763078400000 });
const signedIdentity = await signedIdentities.sign(identity, root);
const signature = await signatures.sign(post, agent, signedIdentity);
const unverifiedSignature = encodeObject(signatures.schema, {
  signedIdentity: Reference.fromBlob(signedIdentity.object),
  object: Reference.fromBlob(post),
  signature: signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte)),
});

const encodeClosure = async (root: TaggedObject) =>
  encodeBundle(root.link, (await Closure.readFrom(root)).blobs.values());

const files: { readonly [name: string]: Uint8Array } = {
  "note.eof": encodeBundle(note.link, [note, reply, photo, noteSchema, schemaRoot]),
  "post.eof": await encodeClosure(post),
  "post-body-misfit.eof": await encodeClosure(postWithMisfitBody),
  "post-body-note.eof": await encodeClosure(postWithNoteBody),
  "body-misfit.eof": encodeBundle(misfitBody.link, [misfitBody, markdownBodySchema, schemaRoot]),
  "signature.eof": await encodeClosure(signature.object),
  "signature-unverified.eof": await encodeClosure(unverifiedSignature),
  "misfit.eof": encodeBundle(misfit.link, [misfit, reply, noteSchema, schemaRoot]),
  "misfit-path-names.eof": encodeBundle(misfitWithPathNames.link, [misfitWithPathNames, pathSchema, schemaRoot]),
  "malformed.eof": encodeBundle(noteWithCutReply.link, [noteWithCutReply, cutReply, noteSchema, schemaRoot]),
  "incomplete.eof": encodeBundle(note.link, [note, reply, noteSchema, schemaRoot]),
  "schema-refused.eof": encodeBundle(writtenToNote.link, [writtenToNote, note, reply, photo, noteSchema, schemaRoot]),
  "note-schema.eof": encodeBundle(noteSchema.link, [noteSchema, schemaRoot]),
  "misfit-schema.eof": encodeBundle(misfitSchema.link, [misfitSchema, schemaRoot]),
  "not-a-bundle.eof": photo.bytes,
  "blob-twice.eof": Uint8Array.from([
    ...encodeBundle(note.link, [note, photo]),
    ...encodeBundle(note.link, [note, photo]).slice(note.bytes.length),
  ]),
};

mkdirSync(directory, { recursive: true });
for (const [name, file] of Object.entries(files)) writeFileSync(new URL(name, directory), file);
console.log(`wrote ${Object.keys(files).length} files to ${directory.pathname}`);
