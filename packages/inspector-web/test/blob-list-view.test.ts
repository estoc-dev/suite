// @vitest-environment happy-dom
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Blob, Closure, encodeObject, LinkValue, ObjectValue, objectFormat, schemaRoot } from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { listBlobs } from "../src/blob-list.ts";
import { blobListView } from "../src/blob-list-view.ts";
import { bundleLinkView } from "../src/link-view.ts";

const linkView = bundleLinkView(undefined, () => {});
const photo = new Blob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link(), pages: array(link()) });
const misfit = new Blob(objectFormat.encode(new ObjectValue(albumSchema.link, { cover: 7 })));
const cutShort = new Blob(misfit.bytes.slice(0, -1));
const writtenToPhoto = new Blob(objectFormat.encode(new ObjectValue(photo.link, {})));
const album = encodeObject(albumSchema, {
  cover: new LinkValue(photo.link),
  pages: [writtenToPhoto, misfit, cutShort].map(({ link }) => new LinkValue(link)),
});

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

async function viewOf(blobs: readonly Blob[], shownLink = album.link) {
  const bundle = decodeBundle(encodeBundle(album.link, blobs));
  return blobListView(await listBlobs(new Closure(bundle.root, bundle.blobs())), shownLink, linkView);
}

describe("the view of a blob list", () => {
  it("has a blob an item, with what it reads as and its size", async () => {
    const view = await viewOf([album, photo, writtenToPhoto, misfit, cutShort, ...albumSchema.blobs]);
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
    const view = await viewOf([album, photo, writtenToPhoto, misfit, cutShort, ...albumSchema.blobs], photo.link);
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
