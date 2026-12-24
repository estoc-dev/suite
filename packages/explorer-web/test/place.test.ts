import { PlainBlob } from "@estoc/object";
import { schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { fragmentOf, placeIn } from "../src/place.ts";

const blob = new PlainBlob(Uint8Array.of(0, 10, 255)).link;
const noteSchema = schema("Note", {}).link;
const other = new PlainBlob(Uint8Array.of(1)).link;

describe("the fragment of a place", () => {
  it.each([
    [{ list: "Blobs" }, "#list=Blobs"],
    [{ list: "Blobs", from: 350 }, "#list=Blobs&from=350"],
    [{ list: "Held Keys & more", from: 0 }, "#list=Held+Keys+%26+more&from=0"],
    [{ list: "Blobs", from: 350, revision: 400 }, "#list=Blobs&from=350&revision=400"],
    [{ list: "Blobs", revision: 0 }, "#list=Blobs&revision=0"],
    [{ objectsOf: noteSchema }, `#objects=${encodeURIComponent(noteSchema)}`],
    [{ objectsOf: noteSchema, from: 50 }, `#objects=${encodeURIComponent(noteSchema)}&from=50`],
    [{ sourcesOf: blob }, `#sources=${encodeURIComponent(blob)}`],
    [{ sourcesOf: blob, from: 0 }, `#sources=${encodeURIComponent(blob)}&from=0`],
    [{ objectsOf: noteSchema, revision: 7 }, `#objects=${encodeURIComponent(noteSchema)}&revision=7`],
    [{ sourcesOf: blob, from: 50, revision: 7 }, `#sources=${encodeURIComponent(blob)}&from=50&revision=7`],
    [{ blob }, `#${blob}`],
    [{ actions: "all" } as const, "#actions"],
    [{ schemas: "all" } as const, "#schemas"],
    [{ schemas: "all", from: 50, revision: 7 } as const, "#schemas&from=50&revision=7"],
    [{ action: blob }, `#action=${encodeURIComponent(blob)}`],
    [
      { action: blob, filledField: { name: "sent to", link: other } },
      `#action=${encodeURIComponent(blob)}&field=sent+to&link=${encodeURIComponent(other)}`,
    ],
  ])("reads back as the place %j", (place, fragment) => {
    expect(fragmentOf(place)).toBe(fragment);
    expect(placeIn(fragment)).toEqual(place);
  });
});

describe("the place in a fragment", () => {
  it.each(["", "#", "#from=3", "#sha256:00", `#${blob.toUpperCase()}`, `#blob=${blob}`, "#action=", "#action=Send"])(
    "is none where %j names no list and no action, and is not a link",
    (fragment) => {
      expect(placeIn(fragment)).toBeUndefined();
    },
  );

  it.each(["#objects=somewhere", "#sources=somewhere", "#sources="])(
    "is none where %j names what is not a link",
    (fragment) => {
      expect(placeIn(fragment)).toBeUndefined();
    },
  );

  it.each([
    `#action=${encodeURIComponent(blob)}&field=to`,
    `#action=${encodeURIComponent(blob)}&link=${encodeURIComponent(other)}`,
    `#action=${encodeURIComponent(blob)}&field=to&link=somewhere`,
  ])("is the action with no field filled in where %j does not name a field and a link", (fragment) => {
    expect(placeIn(fragment)).toEqual({ action: blob });
  });

  it.each([
    "#list=Blobs&from=",
    "#list=Blobs&from=+",
    "#list=Blobs&from=-1",
    "#list=Blobs&from=1.5",
    "#list=Blobs&from=soon",
    "#list=Blobs&from=1e2",
    "#list=Blobs&from=0x10",
    "#list=Blobs&from=99999999999999999999",
  ])("is where the list as shown begins where %j does not count rows", (fragment) => {
    expect(placeIn(fragment)).toEqual({ list: "Blobs" });
  });

  it.each(["#list=Blobs&from=3&revision=", "#list=Blobs&from=3&revision=-1", "#list=Blobs&from=3&revision=many"])(
    "is of all the store holds where %j does not name a revision",
    (fragment) => {
      expect(placeIn(fragment)).toEqual({ list: "Blobs", from: 3 });
    },
  );
});
