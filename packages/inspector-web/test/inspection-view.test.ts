// @vitest-environment happy-dom
import { inspectLink } from "@estoc/inspector";
import { Blob, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { inspectionView } from "../src/inspection-view.ts";
import { bundleLinkView } from "../src/link-view.ts";
import { fileContextOf } from "../src/rendering-view.ts";

const linkView = bundleLinkView(undefined, () => {});
const photo = new Blob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const reader = new Map<Link<unknown>, Blob>([album, photo, ...albumSchema.blobs].map((blob) => [blob.link, blob]));

async function viewAt(link: Link<unknown>, file: ReadonlyMap<Link<unknown>, Blob>): Promise<HTMLElement> {
  return inspectionView(await inspectLink(link, file), fileContextOf(file, linkView));
}

const viewOf = (link: Link<unknown>) => viewAt(link, reader);

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of an inspection", () => {
  it("shows the link alone where no blob is given", async () => {
    const absentLink = new Blob(Uint8Array.of(1)).link;
    const view = await viewOf(absentLink);
    expect(textsOf(view, "dd")).toEqual([absentLink]);
    expect(textsOf(view, ".note")).toEqual(["No blob is given for it."]);
  });

  it("shows the size and the hex of bytes that are not an object", async () => {
    const view = await viewOf(photo.link);
    expect(textsOf(view, "dd")).toEqual([photo.link, "3 bytes"]);
    expect(textsOf(view, ".dump")).toEqual(["000aff"]);
  });

  it("shows bytes that are text as that text", async () => {
    const text = "a line\nand another";
    const blob = new Blob(new TextEncoder().encode(text));
    const view = await viewAt(blob.link, new Map([[blob.link, blob]]));
    expect(textsOf(view, ".dump")).toEqual([text]);
  });

  it("says why a blob that starts as an object is not one, and shows its size and bytes", async () => {
    const cutShort = new Blob(album.bytes.slice(0, 6));
    const view = await viewAt(cutShort.link, new Map([[cutShort.link, cutShort]]));
    expect(textsOf(view, "dd")).toEqual([cutShort.link, "6 bytes"]);
    expect(textsOf(view, ".problem")).toEqual([
      "Starts as an object of the Estoc Object Format, and is not one: the bytes are not a CBOR sequence.",
    ]);
    expect(textsOf(view, ".dump")).toEqual(["da656f663f82"]);
  });

  it("leads from an object to the schema it names and to each link in its data", async () => {
    const view = await viewOf(album.link);
    expect(Array.from(view.querySelectorAll("a"), (anchor) => anchor.getAttribute("href"))).toEqual([
      `#${albumSchema.link}`,
      `#${photo.link}`,
    ]);
  });
});
