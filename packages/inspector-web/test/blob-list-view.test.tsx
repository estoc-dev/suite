// @vitest-environment happy-dom
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type InspectorPage, InspectorPageContext } from "@estoc/inspector";
import {
  type Blob,
  Closure,
  DecodedObject,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  PlainBlob,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { listBlobs } from "../src/blob-list.ts";
import { BlobListView } from "../src/blob-list-view.tsx";
import { render } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const inspectorPage: InspectorPage = { frameScript: "", blobSourceName: "the same file", addressOf: (link) => link };
const photo = new PlainBlob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link(), pages: array(link()) });
const misfit = new TaggedObject(
  new DecodedObject(objectFormat.encode(new ObjectValue(albumSchema.link, { cover: 7 }))),
  new ExtendedScope(noBlobs, [albumSchema, schemaRoot]),
);
const cutShort = new PlainBlob(misfit.bytes.slice(0, -1));
const writtenToPhoto = new TaggedObject(
  new DecodedObject(objectFormat.encode(new ObjectValue(photo.link, {}))),
  new ExtendedScope(noBlobs, [photo]),
);
const album = encodeObject(albumSchema, {
  cover: Reference.fromBlob(photo),
  pages: [writtenToPhoto, misfit, cutShort].map((blob) => Reference.fromBlob(blob)),
});

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

async function viewOf(blobs: readonly Blob[], shownLink = album.link) {
  const bundle = decodeBundle(encodeBundle(album.link, blobs));
  const listedBlobs = await listBlobs(new Closure(bundle.root, bundle.blobs));
  return render(
    <InspectorPageContext value={inspectorPage}>
      <BlobListView blobs={listedBlobs} shownLink={shownLink} />
    </InspectorPageContext>,
  );
}

describe("the view of a blob list", () => {
  it("shows one item per blob, with its inspection and size", async () => {
    const view = await viewOf([album, photo, writtenToPhoto, misfit, cutShort, albumSchema, schemaRoot]);
    const sizeOf = ({ bytes }: Blob) => `${bytes.length} bytes`;
    expect(textsOf(view, "li")).toEqual([
      `${album.link}rootshown` + `Album ${albumSchema.link}${sizeOf(album)}`,
      `${albumSchema.link}Estoc Schema ${schemaRoot.link}${sizeOf(albumSchema)}`,
      `${photo.link}bytes3 bytes`,
      `${writtenToPhoto.link}` +
        `object written to ${photo.link}, which is not a schema of Estoc Schema${sizeOf(writtenToPhoto)}`,
      `${misfit.link}Album ${albumSchema.link}, which its data does not fit${sizeOf(misfit)}`,
      `${cutShort.link}malformed object${sizeOf(cutShort)}`,
      `${schemaRoot.link}bytes${sizeOf(schemaRoot)}`,
    ]);
  });

  it("marks as shown, in words and as current, the blob of the link given, and no other", async () => {
    const view = await viewOf([album, photo, writtenToPhoto, misfit, cutShort, albumSchema, schemaRoot], photo.link);
    expect(Array.from(view.querySelectorAll("li"), (item) => item.getAttribute("aria-current"))).toEqual([
      null,
      null,
      "true",
      null,
      null,
      null,
      null,
    ]);
    expect(textsOf(view, ".mark")).toEqual(["root", "shown"]);
    expect(textsOf(view, "[aria-current] .mark")).toEqual(["shown"]);
  });
});
