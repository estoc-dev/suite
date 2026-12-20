import { mkdirSync, writeFileSync } from "node:fs";
import { encodeMarkdownBody, markdownBodySchema, postSchema } from "@estoc/blog";
import { encodeBundle } from "@estoc/bundle";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  Blob,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  schemaRoot,
  setOf,
  type ValueMap,
} from "@estoc/object";
import { array, boolean, bytes, integer, link, optional, schema, set, string } from "@estoc/schema";

// why: the files to open in the page by hand are written beside the package and kept out of git, as
// this script writes them again.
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
  replies: [new LinkValue(reply.link)],
  tags: setOf(["second", "first", "third"]),
  photo: new LinkValue(photo.link),
});
const misfit = encodeUncheckedObject(noteSchema.link, {
  text: 7,
  replies: [new LinkValue(reply.link), "a reply", [new LinkValue(reply.link)]],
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
  body: new LinkValue(body.link),
});

const { publish, signatures } = loadIdentity([ed25519]);
const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
const signature = await signatures.sign(post, agent, signedIdentity);
const signedPost = [...signatures.schema.blobs, post, body, ...postSchema.blobs, ...markdownBodySchema.blobs];
const signatureAlone = signature.blobs.filter((blob) => blob.link === signature.link);
const unverifiedSignature = encodeObject(signatures.schema, {
  signedIdentity: new LinkValue(signedIdentity.link),
  object: new LinkValue(signature.signedObject),
  signature: signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte)),
});

const files: { readonly [name: string]: Uint8Array } = {
  "note.eof": encodeBundle(note.link, [note, reply, photo, ...noteSchema.blobs]),
  "post.eof": encodeBundle(post.link, [post, body, ...postSchema.blobs, ...markdownBodySchema.blobs]),
  "post-schemas-absent.eof": encodeBundle(post.link, [post, body]),
  "post-body-absent.eof": encodeBundle(post.link, [post, ...postSchema.blobs]),
  "body-misfit.eof": encodeBundle(misfitBody.link, [misfitBody, ...markdownBodySchema.blobs]),
  "body-misfit-schema-absent.eof": encodeBundle(misfitBody.link, [misfitBody]),
  "signature.eof": encodeBundle(signature.link, [...signature.blobs, ...signedPost]),
  "signature-identity-absent.eof": encodeBundle(signature.link, [...signatureAlone, ...signedPost]),
  "signature-unverified.eof": encodeBundle(unverifiedSignature.link, [
    unverifiedSignature,
    ...signedIdentity.blobs,
    ...signedPost,
  ]),
  "misfit.eof": encodeBundle(misfit.link, [misfit, reply, ...noteSchema.blobs]),
  "misfit-path-names.eof": encodeBundle(misfitWithPathNames.link, [misfitWithPathNames, ...pathSchema.blobs]),
  "malformed.eof": encodeBundle(note.link, [note, new Blob(reply.bytes.slice(0, -1)), ...noteSchema.blobs]),
  "left-out.eof": encodeBundle(note.link, [
    note,
    ...noteSchema.blobs,
    misfit,
    new Blob(new TextEncoder().encode("a stray blob")),
  ]),
  "schema-absent.eof": encodeBundle(note.link, [note]),
  "schema-refused.eof": encodeBundle(writtenToNote.link, [writtenToNote, note]),
  "note-schema.eof": encodeBundle(noteSchema.link, noteSchema.blobs),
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
