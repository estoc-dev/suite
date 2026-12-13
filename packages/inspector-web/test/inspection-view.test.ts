// @vitest-environment happy-dom
import { inspect } from "@estoc/inspector";
import { Bytes, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { inspectionView } from "../src/inspection-view.ts";

const photo = new Bytes(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { cover: link() });
const album = encodeObject(albumSchema, { cover: new LinkValue(photo.link) });
const reader = new Map<Link<unknown>, Bytes<unknown>>(
  [album, photo, ...albumSchema.blobs].map((blob) => [blob.link, blob]),
);

const viewOf = async (link: Link<unknown>) => inspectionView(await inspect(link, reader));

const textsOf = (view: HTMLElement, selector: string) =>
  Array.from(view.querySelectorAll(selector), (node) => node.textContent);

describe("the view of an inspection", () => {
  it("shows the link alone where no blob is given", async () => {
    const absentLink = new Bytes(Uint8Array.of(1)).link;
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
    const bytes = new Bytes(new TextEncoder().encode(text));
    const view = inspectionView(await inspect(bytes.link, new Map([[bytes.link, bytes]])));
    expect(textsOf(view, ".dump")).toEqual([text]);
  });

  it("leads from an object to the schema it names and to each link in its data", async () => {
    const view = await viewOf(album.link);
    expect(Array.from(view.querySelectorAll("a"), (anchor) => anchor.getAttribute("href"))).toEqual([
      `#${albumSchema.link}`,
      `#${photo.link}`,
    ]);
  });
});
