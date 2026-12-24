import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner, signatureSchema } from "@estoc/identity";
import {
  type Blob,
  Closure,
  decodeBlob,
  digestOf,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  PlainBlob,
  Reference,
  SchemaObject,
  type Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, bytes, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished } from "vitest";
import { InspectorPageContext, RenderingView, readRendering } from "../src/index.ts";
import { inspectorPage, objectWithBlobs } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

async function viewOf(blob: Blob): Promise<HTMLElement> {
  const rendering = await readRendering(blob);
  const root = document.createElement("div");
  const reactRoot = createRoot(root);
  flushSync(() =>
    reactRoot.render(
      <InspectorPageContext value={inspectorPage}>
        <RenderingView rendering={rendering} />
      </InspectorPageContext>,
    ),
  );
  onTestFinished(() => reactRoot.unmount());
  return root;
}

const objectOf = (bytes: Uint8Array) => new TaggedObject(decodeBlob(bytes), noBlobs);

function viewOfObject(
  objectSchema: SchemaObject | typeof schemaRoot,
  data: ValueMap,
  ...others: readonly Blob[]
): Promise<HTMLElement> {
  const blobs = objectSchema instanceof SchemaObject ? [objectSchema, schemaRoot] : [objectSchema];
  const object = objectOf(objectFormat.encode(new ObjectValue(objectSchema.link, data)));
  return viewOf(objectWithBlobs(object, ...blobs, ...others));
}

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const hrefsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.getAttribute("href"));

const partsOf = (view: HTMLElement) => Array.from(view.children, ({ className, tagName }) => className || tagName);

const photo = new PlainBlob(Uint8Array.of(0, 10, 255));
const noteSchema = schema("Note", { text: string(), tags: array(string()), more: optional(bytes()) });

describe("the view of a rendering", () => {
  it("shows the size and the hex of bytes that are not an object", async () => {
    const view = await viewOf(photo);
    expect(textsOf(view, "dt, dd")).toEqual(["Link", photo.link, "Size", "3 bytes"]);
    expect(textsOf(view, ".dump")).toEqual(["000aff"]);
  });

  it("shows bytes that are text as that text", async () => {
    const text = "a line\nand another";
    const blob = new PlainBlob(new TextEncoder().encode(text));
    const view = await viewOf(blob);
    expect(textsOf(view, ".dump")).toEqual([text]);
  });

  it("says why a blob that starts as an object is not one", async () => {
    const cutShort = new PlainBlob(noteSchema.bytes.slice(0, 6));
    const view = await viewOf(cutShort);
    expect(textsOf(view, ":scope > .problem")).toEqual([
      "Starts as an object of the Estoc Object Format, and is not one: the bytes are not a CBOR sequence.",
    ]);
    expect(textsOf(view, ".dump")).toEqual(["da656f663f82"]);
  });

  it("leads from an object to the schema it names and to each link in its data", async () => {
    const albumSchema = schema("Album", { cover: link(), more: array(link()) });
    const other = new PlainBlob(Uint8Array.of(1));
    const view = await viewOfObject(
      albumSchema,
      { cover: Reference.fromBlob(photo), more: [Reference.fromBlob(other)] },
      photo,
      other,
    );
    expect(hrefsOf(view, "a")).toEqual([`#${albumSchema.link}`, `#${other.link}`, `#${photo.link}`]);
  });

  it("shows the title of the schema, that the data fits it, and a row for each field", async () => {
    const view = await viewOfObject(noteSchema, { text: "<em>a word</em>", tags: [] });
    expect(textsOf(view, ".head dd")).toEqual([
      expect.stringMatching(/^sha256:/),
      expect.stringMatching(/ bytes$/),
      `Note ${noteSchema.link}The data fits it.`,
    ]);
    expect(textsOf(view, "tr")).toEqual([
      "FieldValueType",
      "tags" + "array · 0 items" + "array of string",
      "text" + '"<em>a word</em>"' + "string",
      "more" + "left out" + "bytes · optional",
    ]);
    expect(view.querySelector("em")).toBeNull();
    expect(view.querySelector(".reading")).toBeNull();
  });

  it("marks a problem at the value it is of", async () => {
    const view = await viewOfObject(noteSchema, { text: 7, tags: ["a", 8], more: { at: photo.bytes } });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 3 problems."]);
    expect(textsOf(view, "tbody tr")).toEqual([
      "more" + "map · 1 member" + "not bytes" + "at3 bytes 000aff" + "bytes · optional",
      "tags" + "array · 2 items" + '0"a"' + "18not a string" + "array of string",
      "text7not a stringstring",
    ]);
  });

  it("shows a schema under the text of the schema root, with no types, and that it fits", async () => {
    const view = await viewOf(objectWithBlobs(noteSchema, schemaRoot));
    expect(textsOf(view, ".head dd")[2]).toBe(`Estoc Schema ${schemaRoot.link}The data fits it.`);
    expect(textsOf(view, "th")).toEqual(["Field", "Value"]);
    expect(textsOf(view, ".problem")).toEqual([]);
  });

  it("marks a problem of a schema in the field it is of", async () => {
    const view = await viewOfObject(schemaRoot, { title: "Float", fields: { value: { type: "float" } } });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "tbody tr")).toEqual([
      'title"Float"',
      "fields" +
        "map · 1 member" +
        "valuemap · 1 member" +
        'type"float"' +
        "not one of array, set, link, bytes, integer, string, boolean",
    ]);
  });

  it("shows beside an integer the instant that its format says it is", async () => {
    const logSchema = schema("Log", { at: unixMilliseconds(), seen: array(unixMilliseconds()) });
    const view = await viewOfObject(logSchema, { at: 1763078400000, seen: [0] });
    expect(textsOf(view, "tbody tr")).toEqual([
      "at" + "1763078400000 · 2025-11-14T00:00:00.000Z" + "integer",
      "seen" + "array · 1 item" + "0" + "0 · 1970-01-01T00:00:00.000Z" + "array of integer",
    ]);
  });

  it("marks a problem at its own value, where the name of a field reads as the place of another", async () => {
    const named = schema("Named", { a: array(string()), "a/0": string(), label: string(), "label: detail": string() });
    const view = await viewOfObject(named, {
      a: ["valid nested text"],
      "a/0": 7,
      label: "valid field text",
      "label: detail": 8,
    });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 2 problems."]);
    expect(textsOf(view, "tbody tr")).toEqual([
      "a" + "array · 1 item" + '0"valid nested text"' + "array of string",
      "a/0" + "7" + "not a string" + "string",
      "label" + '"valid field text"' + "string",
      "label: detail" + "8" + "not a string" + "string",
    ]);
  });

  it("shows no type where what the object names as its schema is not one", async () => {
    const note = encodeObject(noteSchema, { text: "a note", tags: [] });
    const toNote = objectOf(objectFormat.encode(new ObjectValue(note.link, { text: "a note" })));
    const refused = await viewOf(objectWithBlobs(toNote, note, noteSchema, schemaRoot));
    expect(textsOf(refused, ".head .problem")).toEqual([expect.stringMatching(/^Not a schema of Estoc Schema: /)]);
    expect(textsOf(refused, ":scope > .note")).toEqual(["The data is not read as fields."]);
  });

  describe("of an object whose data is not read as fields", () => {
    const caption = new PlainBlob(new TextEncoder().encode("a caption"));
    const linkHex = (link: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(link)).toString("hex")}`;
    const album = schema("Album", { title: string() });
    const object = objectOf(
      Uint8Array.from(
        Buffer.from(`da656f663f82${linkHex(album.link)}83${linkHex(photo.link)}01${linkHex(caption.link)}`, "hex"),
      ),
    );
    const viewOfAlbum = () => viewOf(objectWithBlobs(object, photo, caption, album, schemaRoot));

    it("links to what the data links to, in its order, where its data is not a map", async () => {
      const view = await viewOfAlbum();
      expect(textsOf(view, ":scope > .note")).toEqual(["The data is not read as fields."]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link, caption.link]);
      expect(view.querySelector(".fields")).toBeNull();
    });

    it("says why under its schema, where its data is not a map", async () => {
      const view = await viewOfAlbum();
      expect(textsOf(view, ".head .problem")).toEqual([
        "The data does not fit it: the data of an object read by a schema is a map of its fields.",
      ]);
    });

    it("says under its schema where the value is that no field holds, and still links to what the data links to", async () => {
      const titleHex = Buffer.from("title").toString("hex");
      const bytes = Buffer.from(`da656f663f82${linkHex(album.link)}a165${titleHex}82${linkHex(photo.link)}f6`, "hex");
      const view = await viewOf(objectWithBlobs(objectOf(Uint8Array.from(bytes)), photo, album, schemaRoot));
      expect(textsOf(view, ".head .problem")).toEqual([
        'The data does not fit it: ["title","1"]: not a value of the fields of an object.',
      ]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link]);
    });
  });

  it("lists no links apart from the fields of an object whose data is read as fields", async () => {
    const view = await viewOfObject(noteSchema, { text: "a note", tags: [] });
    expect(view.querySelector(".data-links")).toBeNull();
  });

  it("says that an object with no data has no fields", async () => {
    const view = await viewOfObject(schema("Nothing", {}), {});
    expect(textsOf(view, ":scope > .note")).toEqual(["The object has no fields."]);
  });

  it("puts the body the page reads the object as in a frame above its fields, and not its markup in the page", async () => {
    const body = encodeMarkdownBody("a *word* and <b>markup</b>");
    const view = await viewOf(objectWithBlobs(body, markdownBodySchema, schemaRoot));
    expect(textsOf(view, ".reading .band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll(".reading iframe")).toHaveLength(1);
    expect(view.querySelector("em")).toBeNull();
    expect(partsOf(view)).toEqual(["head", "reading", "fields"]);
  });

  it("says above its fields why the page could not read the object", async () => {
    const view = await viewOfObject(
      signatureSchema,
      { signedIdentity: Reference.fromBlob(photo), object: Reference.fromBlob(photo), signature: new Uint8Array(64) },
      photo,
    );
    expect(textsOf(view, ".reading p")).toEqual([
      "Not read by this page as a signature",
      `${photo.link} is not an object: the bytes are not a CBOR sequence`,
    ]);
    expect(hrefsOf(view, "tbody a")).toEqual([`#${photo.link}`, `#${photo.link}`]);
    expect(partsOf(view)).toEqual(["head", "reading", "fields"]);
  });

  it("names who signed, the key that signed and the object of a signature, each as a link to follow", async () => {
    const { identities, keys, signatures, signedIdentities } = loadIdentity([ed25519]);
    const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
    const identity = identities.encode(root.publicKey, { agents: [agent.publicKey], at: 1763078400000 });
    const signedIdentity = await signedIdentities.sign(identity, root);
    const signed = encodeObject(noteSchema, { text: "signed", tags: [] });
    const signature = await signatures.sign(signed, agent, signedIdentity);
    const view = await viewOf((await Closure.readFrom(signature.object)).root);
    expect(textsOf(view, ":scope > .reading > .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading dt")).toEqual(["Identifier", "Key", "Object"]);
    expect(hrefsOf(view, ".reading dd a")).toEqual(
      [keys.encode(root.publicKey).link, keys.encode(agent.publicKey).link, signed.link].map((link) => `#${link}`),
    );
    expect(textsOf(view, ":scope > .reading > .note")).toEqual([
      "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the store among them.",
    ]);
  });
});
