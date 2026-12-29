import { InspectorPageContext } from "@estoc/inspector";
import {
  DecodedObject,
  decodeBlob,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  schemaRoot,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { ActionForms } from "../src/action-page.ts";
import { BlobView } from "../src/blob-view.tsx";
import { composeInspectorPage } from "../src/inspector-page.ts";
import { type PlaceSource, readBlob } from "../src/place-reading.ts";
import {
  type GivenAction,
  snapshotParameterOf,
  sourceHolding,
  sourceOf,
  sourceWithActions,
  sourceWithLinks,
} from "./fixtures.ts";

async function viewOver(source: PlaceSource, link: Link<unknown>): Promise<HTMLElement> {
  const reading = await readBlob(source, new ActionForms(source), link);
  const root = document.createElement("div");
  const reactRoot = createRoot(root);
  flushSync(() =>
    reactRoot.render(
      <InspectorPageContext value={composeInspectorPage("")}>
        <BlobView reading={reading} />
      </InspectorPageContext>,
    ),
  );
  onTestFinished(() => reactRoot.unmount());
  return root;
}

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

const hrefsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.getAttribute("href"));

const photo = decodeBlob(Uint8Array.of(0, 10, 255));

describe("what links to a blob, under its view", () => {
  const target = photo.link;
  const sourcesOf = (count: number) => Array.from({ length: count }, (_, at) => decodeBlob(Uint8Array.of(at)).link);
  const linkedFrom = async (...sources: readonly Link<unknown>[]) =>
    sourceWithLinks(await sourceHolding(sourceOf(), photo), {
      links: [[decodeBlob(Uint8Array.of(255)).link, target], ...sources.map((source) => [target, source] as const)],
    });
  const sectionOf = (view: HTMLElement) => {
    const section = view.querySelector("section:last-of-type");
    assert.instanceOf(section, HTMLElement);
    return section;
  };

  it("is each object that links to it, as a link to that object", async () => {
    const sources = sourcesOf(2);
    const view = await viewOver(await linkedFrom(...sources), target);
    expect(hrefsOf(sectionOf(view), "a")).toEqual(sources.map((link) => `#${link}`));
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    expect(textsOf(sectionOf(view), ".note")).toEqual([]);
  });

  it("is said to be nothing where nothing links to it", async () => {
    const view = await viewOver(await linkedFrom(), target);
    expect(textsOf(sectionOf(view), ".note")).toEqual(["Nothing the store holds links to it."]);
  });

  it("is the first of them where there are more, with a link to the page of them among the blobs it was read of", async () => {
    const sources = sourcesOf(12);
    const view = await viewOver(await linkedFrom(...sources), target);
    expect(textsOf(sectionOf(view), ".note")).toEqual(["The first 10 of 12 objects."]);
    expect(hrefsOf(sectionOf(view), "a")).toEqual([
      ...sources.slice(0, 10).map((link) => `#${link}`),
      `#sources=${encodeURIComponent(target)}&${snapshotParameterOf(13)}`,
    ]);
  });

  it("is replaced by why it was not read, with the blob still shown", async () => {
    const source = await sourceHolding(sourceOf(), photo);
    const view = await viewOver({ ...source, snapshot: () => Promise.reject(new Error("database is locked")) }, target);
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
  const holding = async (...actions: readonly GivenAction[]) =>
    sourceWithActions(await sourceHolding(sourceOf(), note, noteSchema, schemaRoot), ...actions);
  const placeOf = (action: GivenAction, field: string) =>
    `#action=${encodeURIComponent(action.requestSchema.link)}&field=${field}&link=${encodeURIComponent(note.link)}`;

  it("are listed with each field that takes it, each leading to the form with that field filled in", async () => {
    const view = await viewOver(await holding(send, keep), note.link);
    expect(textsOf(view, "h2")).toEqual(["Actions", "Linked from"]);
    const table = view.querySelector("h2 + section");
    assert.instanceOf(table, HTMLElement);
    expect(textsOf(table, "th")).toEqual(["Action", "Field"]);
    expect(textsOf(table, "tbody tr")).toEqual(["Sendnote", "Sendabout", "Keepkept"]);
    expect(hrefsOf(table, "a")).toEqual([placeOf(send, "note"), placeOf(send, "about"), placeOf(keep, "kept")]);
  });

  it("are not listed where no field takes objects that fit its schema, nor for bytes that are not an object", async () => {
    const view = await viewOver(await holding(send), noteSchema.link);
    expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
    const bytes = await viewOver(await sourceHolding(await holding(send), photo), photo.link);
    expect(textsOf(bytes, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(bytes, "h2")).toEqual(["Linked from"]);
  });

  it("are not listed for an object whose data does not fit the schema it is written to", async () => {
    const misfit = new DecodedObject(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })));
    const view = await viewOver(await sourceHolding(await holding(send, keep), misfit), misfit.link);
    expect(textsOf(view, "section:last-of-type .note")).toHaveLength(1);
    expect(textsOf(view, ".head .problem")).toEqual(["The data does not fit it: 1 problem."]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });

  it("are replaced by why they were not read, with the object still shown", async () => {
    const source = await holding(send);
    const view = await viewOver(
      { ...source, actions: () => Promise.reject(new Error("database is locked")) },
      note.link,
    );
    expect(textsOf(view, ".problem")).toEqual(["database is locked"]);
    expect(textsOf(view, ".head .title")).toEqual(["Note"]);
    expect(textsOf(view, "h2")).toEqual(["Linked from"]);
  });
});
