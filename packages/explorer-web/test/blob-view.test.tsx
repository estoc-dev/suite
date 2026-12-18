import { markdownBodyOf, markdownBodySchema, postSchema } from "@estoc/blog";
import { ed25519, loadIdentity, SoftwareSigner } from "@estoc/identity";
import {
  Blob,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  SchemaObject,
  schemaRoot,
  type ValueMap,
} from "@estoc/object";
import { array, bytes, link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { render } from "@solidjs/web";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ActionSource } from "../src/action-page.ts";
import { ActionSessions } from "../src/action-sessions.ts";
import { BlobView } from "../src/blob-view.tsx";
import type { LinkSource } from "../src/link-page.ts";
import { type GivenAction, sourceHolding, sourceOf, sourceWithActions, sourceWithLinks } from "./fixtures.ts";

async function viewOver(
  source: ActionSource & Pick<LinkSource, "sourcesOf">,
  link: Link<unknown>,
): Promise<HTMLElement> {
  const root = document.createElement("div");
  onTestFinished(render(() => <BlobView source={source} sessions={new ActionSessions(source)} link={link} />, root));
  await vi.waitFor(() => expect(root.querySelector(".head")).not.toBeNull());
  return root;
}

const viewAt = (link: Link<unknown>, ...blobs: readonly Blob[]) => viewOver(sourceHolding(sourceOf(), ...blobs), link);

function viewOf(
  objectSchema: SchemaObject | typeof schemaRoot,
  data: ValueMap,
  ...others: readonly Blob[]
): Promise<HTMLElement> {
  const blob = new Blob(objectFormat.encode(new ObjectValue(objectSchema.link, data)));
  const blobs = objectSchema instanceof SchemaObject ? objectSchema.blobs : [objectSchema];
  return viewAt(blob.link, blob, ...blobs, ...others);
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
    const other = new Blob(Uint8Array.of(1)).link;
    const view = await viewOf(albumSchema, {
      cover: new LinkValue(photo.link),
      more: [new LinkValue(other)],
    });
    expect(hrefsOf(view, "a")).toEqual([`#${albumSchema.link}`, `#${other}`, `#${photo.link}`]);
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
    expect(view.querySelector(".rendering")).toBeNull();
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
    const view = await viewAt(noteSchema.link, ...noteSchema.blobs);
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

  it("shows no type where the schema is not given or is not one", async () => {
    const note = new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: "a note", tags: [] })));
    const untyped = await viewAt(note.link, note);
    expect(textsOf(untyped, ".head p")).toEqual(["The runtime gives no blob for it."]);
    expect(textsOf(untyped, "section:first-of-type > .note")).toEqual(["The data is not read as fields."]);

    const toNote = new Blob(objectFormat.encode(new ObjectValue(note.link, { text: "a note" })));
    const refused = await viewAt(toNote.link, toNote, note, ...noteSchema.blobs);
    expect(textsOf(refused, ".head .problem")).toEqual([expect.stringMatching(/^Not a schema of Estoc Schema: /)]);
    expect(textsOf(refused, "section:first-of-type > .note")).toEqual(["The data is not read as fields."]);
  });

  describe("of an object whose data is not read as fields", () => {
    const caption = new Blob(new TextEncoder().encode("a caption"));
    const linkHex = (link: Link<unknown>) => `da656f66215820${Buffer.from(digestOf(link)).toString("hex")}`;
    const album = schema("Album", { title: string() });
    const object = new Blob(
      Uint8Array.from(
        Buffer.from(`da656f663f82${linkHex(album.link)}83${linkHex(photo.link)}01${linkHex(caption.link)}`, "hex"),
      ),
    );

    it.each([
      ["its schema is not given", []],
      ["its data is not a map", album.blobs],
    ])("links to what the data links to, in its order, where %s", async (_, blobs) => {
      const view = await viewAt(object.link, object, ...blobs);
      expect(textsOf(view, "section:first-of-type > .note")).toEqual(["The data is not read as fields."]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link, caption.link]);
      expect(view.querySelector("table.fields")).toBeNull();
    });

    it("says why under its schema, where its data is not a map", async () => {
      const view = await viewAt(object.link, object, ...album.blobs);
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

  it("shows what the page renders the object as above its fields", async () => {
    const body = markdownBodyOf("a *word* and <b>markup</b>");
    const view = await viewAt(body.link, body, ...markdownBodySchema.blobs);
    expect(textsOf(view, ".rendering .band")).toEqual(["Rendered by this page"]);
    expect(textsOf(view, ".rendered em")).toEqual(["word"]);
    expect(view.querySelector(".rendered b")).toBeNull();
    expect(partsOf(view)).toEqual(["head", "rendering", "fields"]);
    expect(textsOf(view, ".head .note")).toEqual(["The data fits it."]);
  });

  it("renders no object whose data does not fit its schema, and marks the problem in its fields", async () => {
    const view = await viewOf(markdownBodySchema, { text: 7 });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "tbody tr")).toEqual(["text7not a stringstring"]);
    expect(partsOf(view)).toEqual(["head", "fields"]);
  });

  describe("of an object whose schema the store lacks and the page holds", () => {
    it("says so under the schema, which it names, and shows the fields and what the page renders it as", async () => {
      const body = markdownBodyOf("a *word*");
      const view = await viewAt(body.link, body);
      expect(textsOf(view, ".head .title")).toEqual(["Markdown Body"]);
      expect(textsOf(view, ".head .note")).toEqual([
        "The runtime gives no blob for it. The page holds this schema, and checks the data by it.",
        "The data fits it.",
      ]);
      expect(textsOf(view, "tr")).toEqual(["FieldValueType", 'text"a *word*"string']);
      expect(textsOf(view, ".rendered em")).toEqual(["word"]);
    });

    it("marks in its fields the problem of data that does not fit", async () => {
      const misfit = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
      const view = await viewAt(misfit.link, misfit);
      expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
      expect(textsOf(view, "tbody tr")).toEqual(["text7not a stringstring"]);
    });
  });

  describe("of a post", () => {
    const body = markdownBodyOf("## Identity\n");
    const post = encodeObject(postSchema, {
      title: "Identity",
      description: "Who signs.",
      publishedOn: "2026-10-20",
      body: new LinkValue(body.link),
    });

    it("has its title, its description and its date, then its body at the link to it", async () => {
      const view = await viewAt(post.link, post, body);
      expect(textsOf(view, ".post p")).toEqual(["Identity", "Who signs.", "Published on 2026-10-20"]);
      expect(textsOf(view, ".band")).toEqual(["Rendered by this page", `Markdown Body ${body.link}`]);
      expect(textsOf(view, ".embedded .rendered h2")).toEqual(["Identity"]);
      expect(hrefsOf(view, ".embedded a")).toEqual([`#${body.link}`]);
    });

    it("has its title and its date where the store lacks its body, and says so in the place of the body", async () => {
      const view = await viewAt(post.link, post);
      expect(textsOf(view, ".post p")).toEqual(["Identity", "Who signs.", "Published on 2026-10-20"]);
      expect(textsOf(view, ".embedded p")).toEqual([body.link, "The runtime gives no blob for it."]);
    });

    it("says in the place of its body that the page does not render bytes that are not an object", async () => {
      const linking = encodeObject(postSchema, {
        title: "Identity",
        publishedOn: "2026-10-20",
        body: new LinkValue(photo.link),
      });
      const view = await viewAt(linking.link, linking, photo);
      expect(textsOf(view, ".embedded p")).toEqual([photo.link, "This page does not render it."]);
    });

    it("has the signature over it, then the post, then its body, at the link of the signature", async () => {
      const { publish, signatures } = loadIdentity([ed25519]);
      const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
      const signature = await signatures.sign(post, root, await publish(root, { at: 1763078400000 }));
      const view = await viewAt(signature.link, ...signature.blobs, post, body);
      expect(textsOf(view, ".band")).toEqual([
        "Rendered by this page",
        `Post ${post.link}`,
        `Markdown Body ${body.link}`,
      ]);
      expect(textsOf(view, ".embedded .embedded .rendered h2")).toEqual(["Identity"]);
    });
  });

  describe("of a signature", () => {
    const { keys, publish, signatures } = loadIdentity([ed25519]);
    const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
    const agent = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2));
    const signed = encodeObject(noteSchema, { text: "signed", tags: [] });
    const signing = async () => {
      const signedIdentity = await publish(root, { agents: [agent.key], at: 1763078400000 });
      return { signedIdentity, signature: await signatures.sign(signed, agent, signedIdentity) };
    };

    it("names who signed, the key that signed and the object, each as a link to follow", async () => {
      const { signature } = await signing();
      const view = await viewAt(signature.link, ...signature.blobs);
      expect(textsOf(view, ".rendering > .band")).toEqual(["Rendered by this page"]);
      expect(textsOf(view, ".rendering dt")).toEqual(["Identifier", "Key", "Object"]);
      expect(hrefsOf(view, ".rendering dd a")).toEqual(
        [keys.encode(root.key).link, keys.encode(agent.key).link, signed.link].map((link) => `#${link}`),
      );
      expect(textsOf(view, ".rendering > .note")).toEqual([
        "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one that the store holds among them.",
      ]);
    });

    it("is of the signature where the store holds a later identity version that does not list its key", async () => {
      const { signedIdentity, signature } = await signing();
      const later = await publish(root, { prior: signedIdentity, at: 1763164800000 });
      const view = await viewAt(signature.link, ...signature.blobs, ...later.blobs);
      expect(textsOf(view, ".rendering > .band")).toEqual(["Rendered by this page"]);
    });

    it("names, as a link to follow, the signed identity that the store lacks", async () => {
      const { signedIdentity, signature } = await signing();
      const view = await viewAt(signature.link, ...signature.blobs.filter(({ link }) => link === signature.link));
      expect(textsOf(view, ".rendering > p")).toEqual([
        "Not rendered by this page",
        `The runtime gives no blob for ${signedIdentity.link}.`,
      ]);
      expect(hrefsOf(view, ".rendering > .note a")).toEqual([`#${signedIdentity.link}`]);
    });

    it("says that the signature does not verify, for one whose bytes are altered", async () => {
      const { signedIdentity, signature } = await signing();
      const altered = encodeObject(signatures.schema, {
        signedIdentity: new LinkValue(signedIdentity.link),
        object: new LinkValue(signed.link),
        signature: signature.signature.map((byte, index) => (index === 1 ? byte ^ 1 : byte)),
      });
      const view = await viewAt(altered.link, altered, ...signedIdentity.blobs);
      expect(textsOf(view, ".rendering > p")).toEqual([
        "Not rendered by this page",
        `the signature does not verify for ${signed.link}`,
      ]);
    });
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
    await vi.waitFor(() => expect(hrefsOf(sectionOf(view), "a")).toEqual(sources.map((link) => `#${link}`)));
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    expect(textsOf(sectionOf(view), ".note")).toEqual([]);
  });

  it("is said to be nothing where nothing links to it", async () => {
    const view = await viewOver(linkedFrom(), target);
    await vi.waitFor(() => expect(textsOf(sectionOf(view), ".note")).toEqual(["Nothing the store holds links to it."]));
  });

  it("is the first of them where there are more, with a link to the page of them among the blobs it was read of", async () => {
    const sources = sourcesOf(12);
    const view = await viewOver(linkedFrom(...sources), target);
    await vi.waitFor(() => expect(textsOf(sectionOf(view), ".note")).toEqual(["The first 10 of 12 objects."]));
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
    await vi.waitFor(() => expect(textsOf(sectionOf(view), ".problem")).toEqual(["database is locked"]));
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
    await vi.waitFor(() => expect(textsOf(view, "h2")).toEqual(["Actions", "Linked from"]));
    const table = view.querySelector("h2 + section");
    assert.instanceOf(table, HTMLElement);
    expect(textsOf(table, "th")).toEqual(["Action", "Field"]);
    expect(textsOf(table, "tbody tr")).toEqual(["Sendnote", "Sendabout", "Keepkept"]);
    expect(hrefsOf(table, "a")).toEqual([placeOf(send, "note"), placeOf(send, "about"), placeOf(keep, "kept")]);
  });

  it("are not listed where no field takes objects that fit its schema, nor for bytes that are not an object", async () => {
    const view = await viewOver(holding(send), noteSchema.link);
    await vi.waitFor(() => expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1));
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    const bytes = await viewOver(sourceHolding(holding(send), photo), photo.link);
    await vi.waitFor(() => expect(textsOf(bytes, "section:last-of-type .note")).toHaveLength(1));
    expect(textsOf(bytes, "h2")).toEqual(["Linked from"]);
  });

  it("are not listed for an object whose data does not fit the schema it is written to", async () => {
    const misfit = new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })));
    const view = await viewOver(sourceHolding(holding(send, keep), misfit), misfit.link);
    await vi.waitFor(() => expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1));
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });

  it("are replaced by why they were not read, with the object still shown", async () => {
    const source = holding(send);
    const view = await viewOver(
      { ...source, actions: () => Promise.reject(new Error("database is locked")) },
      note.link,
    );
    await vi.waitFor(() => expect(textsOf(view, ".problem")).toEqual(["database is locked"]));
    expect(textsOf(view, ".head .title")).toEqual(["Note"]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });
});
