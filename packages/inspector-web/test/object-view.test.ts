// @vitest-environment happy-dom
import { markdownBodySchema } from "@estoc/blog";
import { inspectObject } from "@estoc/inspector";
import {
  Blob,
  digestOf,
  type Link,
  ObjectValue,
  objectFormat,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, schema, string, unixMilliseconds } from "@estoc/schema";
import { describe, expect, it, vi } from "vitest";
import { bundleLinkView } from "../src/link-view.ts";
import { objectView } from "../src/object-view.ts";
import { renderers } from "../src/renderers.ts";
import { fileContextOf } from "../src/rendering-view.ts";

const linkView = bundleLinkView(undefined, () => {});

async function viewOver(object: TaggedObject, ...blobs: readonly Blob[]): Promise<HTMLElement> {
  const file = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  return objectView(await inspectObject(object, file, renderers.schemas), fileContextOf(file, linkView));
}

function viewOf(objectSchema: SchemaObject | typeof schemaRoot, data: ValueMap): Promise<HTMLElement> {
  const object = new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(objectSchema.link, data))));
  return viewOver(object, ...(objectSchema instanceof SchemaObject ? objectSchema.blobs : [objectSchema]));
}

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const partsOf = (view: HTMLElement) => Array.from(view.children, ({ className, tagName }) => className || tagName);

describe("the view of an object", () => {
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

  it("marks a problem at the value it is of", async () => {
    const view = await viewOf(schema("Note", { text: string(), tags: array(string()) }), { text: 7, tags: ["a", 8] });
    expect(textsOf(view, "tr")).toEqual([
      "FieldValueType",
      "tags" + "array · 2 items" + '0"a"' + "18not a string" + "array of string",
      "text7not a stringstring",
    ]);
  });

  it("shows a schema under the text of the schema root, with no types, and marks a problem in the field it is of", async () => {
    const view = await viewOf(schemaRoot, { title: "Float", fields: { value: { type: "float" } } });
    expect(textsOf(view, ".head .title")).toEqual(["Estoc Schema"]);
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "tr")).toEqual([
      "FieldValue",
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

  describe("whose data is not read as fields", () => {
    const photo = new Blob(new TextEncoder().encode("a photo"));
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
    const viewWith = (...blobs: Blob[]) => viewOver(object, ...blobs);

    it.each([
      ["its schema is not given", []],
      ["its data is not a map", album.blobs],
    ])("links to what the data links to, in its order, where %s", async (_, blobs) => {
      const view = await viewWith(...blobs);
      expect(textsOf(view, "section > .note")).toEqual(["The data is not read as fields."]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link, caption.link]);
      expect(view.querySelector("table")).toBeNull();
    });

    it("says why under its schema, where its data is not a map", async () => {
      const view = await viewWith(...album.blobs);
      expect(textsOf(view, ".head .problem")).toEqual([
        "The data does not fit it: the data of an object read by a schema is a map of its fields.",
      ]);
    });

    it("says under its schema where the value is that no field holds, and still links to what the data links to", async () => {
      const titleHex = Buffer.from("title").toString("hex");
      const bytes = Buffer.from(`da656f663f82${linkHex(album.link)}a165${titleHex}82${linkHex(photo.link)}f6`, "hex");
      const view = await viewOver(new TaggedObject(new Blob(Uint8Array.from(bytes))), ...album.blobs);
      expect(textsOf(view, ".head .problem")).toEqual([
        'The data does not fit it: ["title","1"]: not a value of the fields of an object.',
      ]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link]);
    });
  });

  it("lists no links apart from its fields where the data is read as fields", async () => {
    const view = await viewOf(schema("Note", { text: string() }), { text: "a note" });
    expect(view.querySelector(".data-links")).toBeNull();
  });

  it("shows what the page renders the object as above its fields", async () => {
    const view = await viewOf(markdownBodySchema, { text: "a *word*" });
    await vi.waitFor(() => expect(textsOf(view, ".rendering .band")).toEqual(["Rendered by this page"]));
    expect(textsOf(view, ".rendered em")).toEqual(["word"]);
    expect(partsOf(view)).toEqual(["head", "rendering", "TABLE"]);
  });

  it("renders no object whose data does not fit its schema, and marks the problem in its fields", async () => {
    const view = await viewOf(markdownBodySchema, { text: 7 });
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "tbody tr")).toEqual(["text7not a stringstring"]);
    expect(partsOf(view)).toEqual(["head", "TABLE"]);
  });

  it("shows the fields alone where the page has no renderer of the schema of the object", async () => {
    const view = await viewOf(schema("Note", { text: string() }), { text: "<em>a word</em>" });
    expect(partsOf(view)).toEqual(["head", "TABLE"]);
    expect(view.querySelector("em")).toBeNull();
  });

  describe("whose schema the file leaves out and the page holds", () => {
    const viewOf = (data: ValueMap) =>
      viewOver(new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, data)))));

    it("says so under the schema, which it names, and that the data fits it", async () => {
      const view = await viewOf({ text: "a *word*" });
      expect(textsOf(view, ".head .title")).toEqual(["Markdown Body"]);
      expect(textsOf(view, ".head .note")).toEqual([
        "No blob is given for it. The page holds this schema, and checks the data by it.",
        "The data fits it.",
      ]);
    });

    it("shows its fields with their types, and what the page renders it as", async () => {
      const view = await viewOf({ text: "a *word*" });
      expect(textsOf(view, "tr")).toEqual(["FieldValueType", 'text"a *word*"string']);
      await vi.waitFor(() => expect(textsOf(view, ".rendered em")).toEqual(["word"]));
    });

    it("marks in its fields the problem of data that does not fit", async () => {
      const view = await viewOf({ text: 7 });
      expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
      expect(textsOf(view, "tbody tr")).toEqual(["text7not a stringstring"]);
    });
  });

  it("does not say of the schema root, which the page holds with no blob given, that it is not given", async () => {
    const noteSchema = schema("Note", { text: string() });
    const view = await viewOver(new TaggedObject(noteSchema));
    expect(textsOf(view, ".head .note")).toEqual(["The data fits it."]);
  });
});
