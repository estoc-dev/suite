import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner, signatureSchema } from "@estoc/identity";
import {
  Blob,
  blobsOf,
  Closure,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, bytes, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import type { ActionSource } from "../src/action-page.ts";
import { ActionSessions } from "../src/action-sessions.ts";
import { BlobView } from "../src/blob-view.tsx";
import type { LinkSource } from "../src/link-page.ts";
import { readBlob } from "../src/place-reading.ts";
import { FrameScript } from "../src/sandbox-frame-view.tsx";
import { type GivenAction, sourceHolding, sourceOf, sourceWithActions, sourceWithLinks } from "./fixtures.ts";

async function viewOver(
  source: ActionSource & Pick<LinkSource, "sourcesOf">,
  link: Link<unknown>,
): Promise<HTMLElement> {
  const reading = await readBlob(source, new ActionSessions(source), link);
  const root = document.createElement("div");
  const reactRoot = createRoot(root);
  flushSync(() =>
    reactRoot.render(
      <FrameScript value="">
        <BlobView reading={reading} />
      </FrameScript>,
    ),
  );
  onTestFinished(() => reactRoot.unmount());
  return root;
}

const viewAt = (link: Link<unknown>, ...blobs: readonly Blob[]) => viewOver(sourceHolding(sourceOf(), ...blobs), link);

const closureView = (closure: Closure<TaggedObject>) => viewAt(closure.root.link, ...closure.blobs.values());

function viewOf(
  objectSchema: SchemaObject | typeof schemaRoot,
  data: ValueMap,
  ...others: readonly Blob[]
): Promise<HTMLElement> {
  const object = new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(objectSchema.link, data))));
  const blobs = objectSchema instanceof SchemaObject ? objectSchema.blobs : [objectSchema];
  return closureView(new Closure(object, [...blobs, ...others]));
}

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const hrefsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.getAttribute("href"));

const partsOf = (view: HTMLElement) =>
  Array.from(view.querySelector(".card")?.children ?? [], ({ className, tagName }) => className || tagName);

const photo = new Blob(Uint8Array.of(0, 10, 255));
const noteSchema = schema("Note", { text: string(), tags: array(string()), more: optional(bytes()) });

describe("the view of a blob", () => {
  it("shows the link alone where no blob is given for it", async () => {
    const view = await viewAt(photo.link);
    expect(textsOf(view, "dt, dd")).toEqual(["Link", photo.link]);
    expect(textsOf(view, "section:first-of-type .note")).toEqual(["The runtime gives no blob for it."]);
  });

  it("shows the size and the hex of bytes that are not an object", async () => {
    const view = await viewAt(photo.link, photo);
    expect(textsOf(view, "dt, dd")).toEqual(["Link", photo.link, "Size", "3 bytes"]);
    expect(textsOf(view, ".dump")).toEqual(["000aff"]);
  });

  it("shows bytes that are text as that text", async () => {
    const text = "a line\nand another";
    const blob = new Blob(new TextEncoder().encode(text));
    const view = await viewAt(blob.link, blob);
    expect(textsOf(view, ".dump")).toEqual([text]);
  });

  it("says why a blob that starts as an object is not one", async () => {
    const cutShort = new Blob(noteSchema.bytes.slice(0, 6));
    const view = await viewAt(cutShort.link, cutShort);
    expect(textsOf(view, "section:first-of-type .problem")).toEqual([
      "Starts as an object of the Estoc Object Format, and is not one: the bytes are not a CBOR sequence.",
    ]);
    expect(textsOf(view, ".dump")).toEqual(["da656f663f82"]);
  });

  it("leads from an object to the schema it names and to each link in its data", async () => {
    const albumSchema = schema("Album", { cover: link(), more: array(link()) });
    const other = new Blob(Uint8Array.of(1));
    const view = await viewOf(
      albumSchema,
      { cover: new LinkValue(photo.link), more: [new LinkValue(other.link)] },
      photo,
      other,
    );
    expect(hrefsOf(view, "a")).toEqual([`#${albumSchema.link}`, `#${other.link}`, `#${photo.link}`]);
  });

  it("shows the title of the schema, that the data fits it, and a row for each field", async () => {
    const view = await viewOf(noteSchema, { text: "<em>a word</em>", tags: [] });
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
    const view = await viewOf(noteSchema, { text: 7, tags: ["a", 8], more: { at: photo.bytes } });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 3 problems."]);
    expect(textsOf(view, "tbody tr")).toEqual([
      "more" + "map · 1 member" + "not bytes" + "at3 bytes 000aff" + "bytes · optional",
      "tags" + "array · 2 items" + '0"a"' + "18not a string" + "array of string",
      "text7not a stringstring",
    ]);
  });

  it("shows a schema under the text of the schema root, with no types, and that it fits", async () => {
    const view = await closureView(new Closure(noteSchema, noteSchema.blobs));
    expect(textsOf(view, ".head dd")[2]).toBe(`Estoc Schema ${schemaRoot.link}The data fits it.`);
    expect(textsOf(view, "th")).toEqual(["Field", "Value"]);
    expect(textsOf(view, ".problem")).toEqual([]);
  });

  it("marks a problem of a schema in the field it is of", async () => {
    const view = await viewOf(schemaRoot, { title: "Float", fields: { value: { type: "float" } } });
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
    const view = await viewOf(logSchema, { at: 1763078400000, seen: [0] });
    expect(textsOf(view, "tbody tr")).toEqual([
      "at" + "1763078400000 · 2025-11-14T00:00:00.000Z" + "integer",
      "seen" + "array · 1 item" + "0" + "0 · 1970-01-01T00:00:00.000Z" + "array of integer",
    ]);
  });

  it("marks a problem at its own value, where the name of a field reads as the place of another", async () => {
    const named = schema("Named", { a: array(string()), "a/0": string(), label: string(), "label: detail": string() });
    const view = await viewOf(named, {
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
    const note = new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: "a note", tags: [] })));
    const toNote = new Blob(objectFormat.encode(new ObjectValue(note.link, { text: "a note" })));
    const refused = await closureView(new Closure(new TaggedObject(toNote), [note, ...noteSchema.blobs]));
    expect(textsOf(refused, ".head .problem")).toEqual([expect.stringMatching(/^Not a schema of Estoc Schema: /)]);
    expect(textsOf(refused, "section:first-of-type > .note")).toEqual(["The data is not read as fields."]);
  });

  describe("of an object whose data is not read as fields", () => {
    const caption = new Blob(new TextEncoder().encode("a caption"));
    const linkHex = (link: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(link)).toString("hex")}`;
    const album = schema("Album", { title: string() });
    const object = new TaggedObject(
      new Blob(
        Uint8Array.from(
          Buffer.from(`da656f663f82${linkHex(album.link)}83${linkHex(photo.link)}01${linkHex(caption.link)}`, "hex"),
        ),
      ),
    );
    const closure = new Closure(object, [photo, caption, ...album.blobs]);

    it("links to what the data links to, in its order, where its data is not a map", async () => {
      const view = await closureView(closure);
      expect(textsOf(view, "section:first-of-type > .note")).toEqual(["The data is not read as fields."]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link, caption.link]);
      expect(view.querySelector("table.fields")).toBeNull();
    });

    it("says why under its schema, where its data is not a map", async () => {
      const view = await closureView(closure);
      expect(textsOf(view, ".head .problem")).toEqual([
        "The data does not fit it: the data of an object read by a schema is a map of its fields.",
      ]);
    });
  });

  it("lists no links apart from the fields of an object whose data is read as fields", async () => {
    const view = await viewOf(noteSchema, { text: "a note", tags: [] });
    expect(view.querySelector(".data-links")).toBeNull();
  });

  it("says that an object with no data has no fields", async () => {
    const view = await viewOf(schema("Nothing", {}), {});
    expect(textsOf(view, "section:first-of-type > .note")).toEqual(["The object has no fields."]);
  });

  it("puts the body the page reads the object as in a frame above its fields, and not its markup in the page", async () => {
    const body = encodeMarkdownBody("a *word* and <b>markup</b>");
    const view = await closureView(new Closure(body, markdownBodySchema.blobs));
    expect(textsOf(view, ".reading .band")).toEqual(["Being read by this page as the body of a post"]);
    expect(view.querySelectorAll(".reading iframe")).toHaveLength(1);
    expect(view.querySelector("em")).toBeNull();
    expect(partsOf(view)).toEqual(["head", "reading", "fields"]);
  });

  it("says above its fields why the page could not read the object", async () => {
    const view = await viewOf(
      signatureSchema,
      { signedIdentity: new LinkValue(photo.link), object: new LinkValue(photo.link), signature: new Uint8Array(64) },
      photo,
    );
    expect(textsOf(view, ".reading p")).toEqual([
      "Not read by this page as a signature",
      "the bytes are not a CBOR sequence",
    ]);
    expect(hrefsOf(view, "tbody a")).toEqual([`#${photo.link}`, `#${photo.link}`]);
    expect(partsOf(view)).toEqual(["head", "reading", "fields"]);
  });

  it("names who signed, the key that signed and the object of a signature, each as a link to follow", async () => {
    const { keys, publish, signatures } = loadIdentity([ed25519]);
    const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
    const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 1763078400000 });
    const signed = encodeObject(noteSchema, { text: "signed", tags: [] });
    const signature = await signatures.sign(signed, agent, signedIdentity);
    const view = await closureView(new Closure(signature.object, [...signature.blobs, ...blobsOf(signed)]));
    expect(textsOf(view, ".reading .band")).toEqual(["Read by this page as a signature"]);
    expect(textsOf(view, ".reading dt")).toEqual(["Identifier", "Key", "Object"]);
    expect(hrefsOf(view, ".reading dd a")).toEqual(
      [keys.encode(root.publicKey).link, keys.encode(agent.publicKey).link, signed.link].map((link) => `#${link}`),
    );
    expect(textsOf(view, ".reading .note")).toEqual([
      "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one that the store holds among them.",
    ]);
  });
});

describe("what links to a blob, under its view", () => {
  const target = photo.link;
  const sourcesOf = (count: number) => Array.from({ length: count }, (_, at) => new Blob(Uint8Array.of(at)).link);
  const linkedFrom = (...sources: readonly Link<unknown>[]) =>
    sourceWithLinks(sourceOf(), {
      links: [[new Blob(Uint8Array.of(255)).link, target], ...sources.map((source) => [target, source] as const)],
    });
  const sectionOf = (view: HTMLElement) => {
    const section = view.querySelector("section:last-of-type");
    assert.instanceOf(section, HTMLElement);
    return section;
  };

  it("is each object that links to it, as a link to that object", async () => {
    const sources = sourcesOf(2);
    const view = await viewOver(linkedFrom(...sources), target);
    expect(hrefsOf(sectionOf(view), "a")).toEqual(sources.map((link) => `#${link}`));
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    expect(textsOf(sectionOf(view), ".note")).toEqual([]);
  });

  it("is said to be nothing where nothing links to it", async () => {
    const view = await viewOver(linkedFrom(), target);
    expect(textsOf(sectionOf(view), ".note")).toEqual(["Nothing the store holds links to it."]);
  });

  it("is the first of them where there are more, with a link to the page of them among the blobs it was read of", async () => {
    const sources = sourcesOf(12);
    const view = await viewOver(linkedFrom(...sources), target);
    expect(textsOf(sectionOf(view), ".note")).toEqual(["The first 10 of 12 objects."]);
    expect(hrefsOf(sectionOf(view), "a")).toEqual([
      ...sources.slice(0, 10).map((link) => `#${link}`),
      `#sources=${encodeURIComponent(target)}&revision=13`,
    ]);
  });

  it("is replaced by why it was not read, with the blob still shown", async () => {
    const source = sourceHolding(sourceOf(), photo);
    const view = await viewOver(
      { ...source, sourcesOf: () => Promise.reject(new Error("database is locked")) },
      target,
    );
    expect(textsOf(sectionOf(view), ".problem")).toEqual(["database is locked"]);
    expect(textsOf(view, "dt, dd")).toEqual(["Link", target, "Size", "3 bytes"]);
  });
});

describe("the actions that take an object, under its view", () => {
  const noteSchema = schema("Note", { text: string() });
  const note = encodeObject(noteSchema, { text: "a note" });
  const send: GivenAction = {
    requestSchema: schema("Send", { note: link(), to: array(link()), about: link() }),
    resultSchema: schema("Sent", {}),
    targetSchemas: { note: noteSchema, about: noteSchema, to: schema("Reader", {}) },
    perform: async () => ({ result: {}, commits: [] }),
  };
  const keep: GivenAction = {
    requestSchema: schema("Keep", { kept: array(link()) }),
    resultSchema: schema("Kept", {}),
    targetSchemas: { kept: noteSchema },
    perform: async () => ({ result: {}, commits: [] }),
  };
  const holding = (...actions: readonly GivenAction[]) =>
    sourceWithActions(sourceHolding(sourceOf(), note, ...noteSchema.blobs), ...actions);
  const placeOf = (action: GivenAction, field: string) =>
    `#action=${encodeURIComponent(action.requestSchema.link)}&field=${field}&link=${encodeURIComponent(note.link)}`;

  it("are listed with each field that takes it, each leading to the form with that field filled in", async () => {
    const view = await viewOver(holding(send, keep), note.link);
    expect(textsOf(view, "h2")).toEqual(["Actions", "Linked from"]);
    const table = view.querySelector("h2 + section");
    assert.instanceOf(table, HTMLElement);
    expect(textsOf(table, "th")).toEqual(["Action", "Field"]);
    expect(textsOf(table, "tbody tr")).toEqual(["Sendnote", "Sendabout", "Keepkept"]);
    expect(hrefsOf(table, "a")).toEqual([placeOf(send, "note"), placeOf(send, "about"), placeOf(keep, "kept")]);
  });

  it("are not listed where no field takes objects that fit its schema, nor for bytes that are not an object", async () => {
    const view = await viewOver(holding(send), noteSchema.link);
    expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    const bytes = await viewOver(sourceHolding(holding(send), photo), photo.link);
    expect(textsOf(bytes, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(bytes, "h2")).toEqual(["Linked from"]);
  });

  it("are not listed for an object whose data does not fit the schema it is written to", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })));
    const view = await viewOver(sourceHolding(holding(send, keep), misfit), misfit.link);
    expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });

  it("are replaced by why they were not read, with the object still shown", async () => {
    const source = holding(send);
    const view = await viewOver(
      { ...source, actions: () => Promise.reject(new Error("database is locked")) },
      note.link,
    );
    expect(textsOf(view, ".problem")).toEqual(["database is locked"]);
    expect(textsOf(view, ".head .title")).toEqual(["Note"]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });
});
