// @vitest-environment happy-dom
import { markdownBodyOf, markdownBodySchema } from "@estoc/blog";
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Blob, encodeObject, LinkValue, ObjectValue, objectFormat, schemaRoot } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { blobListOf } from "../src/blob-list.ts";
import { blobListView } from "../src/blob-list-view.ts";
import { bundleLinkView } from "../src/link-view.ts";

const linkView = bundleLinkView(undefined, () => {});
const photo = new Blob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const misfit = new Blob(objectFormat.encode(new ObjectValue(albumSchema.link, { cover: 7 })));
const cutShort = new Blob(album.bytes.slice(0, -1));
const stray = new Blob(objectFormat.encode(new ObjectValue(album.link, {})));

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of a blob list", () => {
  it("has a blob an item, with what it reads as and its size", async () => {
    const bundle = decodeBundle(
      encodeBundle(album.link, [album, photo, ...albumSchema.blobs, stray, misfit, cutShort]),
    );
    const view = blobListView(await blobListOf(bundle), photo.link, linkView);
    const sizeOf = ({ bytes }: Blob) => `${bytes.length} bytes`;
    expect(textsOf(view, "li")).toEqual([
      `${album.link}root` + `Album ${albumSchema.link}${sizeOf(album)}`,
      `${photo.link}bytes3 bytes`,
      `${albumSchema.link}Estoc Schema ${schemaRoot.link}${sizeOf(albumSchema)}`,
      `${schemaRoot.link}bytes${sizeOf(schemaRoot)}`,
      `${stray.link}not reached from the root` +
        `object written to ${album.link}, which is not a schema of Estoc Schema${sizeOf(stray)}`,
      `${misfit.link}not reached from the root` +
        `Album ${albumSchema.link}, which its data does not fit${sizeOf(misfit)}`,
      `${cutShort.link}not reached from the root` + `malformed object${sizeOf(cutShort)}`,
    ]);
  });

  it("marks as shown the blob of the link given, and no other", async () => {
    const bundle = decodeBundle(encodeBundle(album.link, [album, photo]));
    const view = blobListView(await blobListOf(bundle), photo.link, linkView);
    expect(Array.from(view.querySelectorAll("li"), (item) => item.getAttribute("aria-current"))).toEqual([
      null,
      "true",
    ]);
  });

  it("says of an object whose schema the bundle leaves out that no blob is given for it", async () => {
    const bundle = decodeBundle(encodeBundle(album.link, [album]));
    const view = blobListView(await blobListOf(bundle), album.link, linkView);
    expect(textsOf(view, "li")).toEqual([
      `${album.link}root` +
        `object written to ${albumSchema.link}, for which no blob is given${album.bytes.length} bytes`,
    ]);
  });

  it("names the schema the page holds of an object whose schema the bundle leaves out, and says that no blob is given for it", async () => {
    const body = markdownBodyOf("## Identity\n");
    const misfitBody = new Blob(objectFormat.encode(new ObjectValue(markdownBodySchema.link, { text: 7 })));
    const bundle = decodeBundle(encodeBundle(body.link, [body, misfitBody]));
    const view = blobListView(await blobListOf(bundle), body.link, linkView);
    const sizeOf = ({ bytes }: Blob) => `${bytes.length} bytes`;
    expect(textsOf(view, "li")).toEqual([
      `${body.link}root` + `Markdown Body ${markdownBodySchema.link}, for which no blob is given${sizeOf(body)}`,
      `${misfitBody.link}not reached from the root` +
        `Markdown Body ${markdownBodySchema.link}, for which no blob is given, which its data does not fit${sizeOf(misfitBody)}`,
    ]);
  });
});
