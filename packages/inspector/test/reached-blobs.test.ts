import { Blob, encodeObject, LinkValue } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { readReachedBlobs } from "../src/index.ts";
import { readerOf } from "./fixtures.ts";

const photo = new Blob(Uint8Array.of(0, 10, 255));
const albumSchema = schema("Album", { title: string(), cover: optional(link()) });
const album = encodeObject(albumSchema, { title: "Root", cover: new LinkValue(photo.link) });

const linksOf = async (...args: Parameters<typeof readReachedBlobs>) =>
  new Set((await readReachedBlobs(...args)).keys());

describe("the blobs reached from a link", () => {
  it("are those the reader gives of what the link reaches, each once, and no others it gives", async () => {
    const stray = new Blob(Uint8Array.of(1));
    const reader = readerOf(album, photo, stray, ...albumSchema.blobs);
    expect(await linksOf(reader, album.link)).toEqual(
      new Set([album.link, photo.link, ...albumSchema.blobs.map(({ link }) => link)]),
    );
  });

  it("leave out a blob the reader lacks, and are followed past those it gives", async () => {
    expect(await linksOf(readerOf(album, ...albumSchema.blobs), album.link)).toEqual(
      new Set([album.link, ...albumSchema.blobs.map(({ link }) => link)]),
    );
    expect(await linksOf(readerOf(album, photo), album.link)).toEqual(new Set([album.link, photo.link]));
  });

  it("are none for a link the reader gives no blob for", async () => {
    expect(await linksOf(readerOf(), album.link)).toEqual(new Set());
  });
});
