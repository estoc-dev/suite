// @vitest-environment happy-dom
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
import { describe, expect, it } from "vitest";
import { h } from "../src/dom.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { objectView } from "../src/object-view.ts";

const linkView = bundleLinkView(undefined, () => {});

async function viewOf(
  objectSchema: SchemaObject | typeof schemaRoot,
  data: ValueMap,
  readingPart?: HTMLElement,
): Promise<HTMLElement> {
  const object = new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(objectSchema.link, data))));
  const blobs = objectSchema instanceof SchemaObject ? objectSchema.blobs : [objectSchema];
  const reader = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  return objectView(await inspectObject(object, reader), linkView, { readingPart });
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
    const viewOver = async (...blobs: Blob[]) => {
      const reader = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
      return objectView(await inspectObject(object, reader), linkView);
    };

    it.each([
      ["its schema is not given", []],
      ["its data is not a map", album.blobs],
    ])("links to what the data links to, in its order, where %s", async (_, blobs) => {
      const view = await viewOver(...blobs);
      expect(textsOf(view, "section > .note")).toEqual(["The data is not read as fields."]);
      expect(textsOf(view, ".data-links a")).toEqual([photo.link, caption.link]);
      expect(view.querySelector("table")).toBeNull();
    });

    it("says why under its schema, where its data is not a map", async () => {
      const view = await viewOver(...album.blobs);
      expect(textsOf(view, ".head .problem")).toEqual([
        "The data does not fit it: the data of an object read by a schema is a map of its fields.",
      ]);
    });

    it("says under its schema where the value is that no field holds, and still links to what the data links to", async () => {
      const titleHex = Buffer.from("title").toString("hex");
      const bytes = Buffer.from(`da656f663f82${linkHex(album.link)}a165${titleHex}82${linkHex(photo.link)}f6`, "hex");
      const reader = new Map<Link<unknown>, Blob>(album.blobs.map((blob) => [blob.link, blob]));
      const view = objectView(
        await inspectObject(new TaggedObject(new Blob(Uint8Array.from(bytes))), reader),
        linkView,
      );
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

  it("shows what the page reads the object as above its fields", async () => {
    const view = await viewOf(schema("Note", { text: string() }), { text: "a note" }, h("div", { class: "reading" }));
    expect(partsOf(view)).toEqual(["head", "reading", "TABLE"]);
  });

  it("shows the fields alone, and as text, where the page reads the object as nothing", async () => {
    const view = await viewOf(schema("Note", { text: string() }), { text: "<em>a word</em>" });
    expect(view.querySelector(".reading")).toBeNull();
    expect(view.querySelector("em")).toBeNull();
  });
});
