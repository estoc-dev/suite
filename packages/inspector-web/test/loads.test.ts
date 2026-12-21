import { encodeBundle } from "@estoc/bundle";
import { Closure, encodeObject } from "@estoc/object";
import { schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { Loads } from "../src/loads.ts";

const album = encodeObject(schema("Album", {}), {});
const albumFile = new File([encodeBundle(album.link, (await Closure.readFrom(album)).blobs.values())], "album.eof");

describe("the loads held", () => {
  it("are found by their keys, and none by what is not the key of one", () => {
    const loads = new Loads();
    const load = loads.readFile(albumFile);
    expect(loads.findLoad(load.key)).toBe(load);
    expect(loads.findLoad(null)).toBeUndefined();
    expect(new Loads().findLoad(load.key)).toBeUndefined();
  });

  it("are one for each reading of a file, and each has ended once its file is read", async () => {
    const loads = new Loads();
    const [first, last] = [loads.readFile(albumFile), loads.readFile(albumFile)];
    expect(first.key).not.toBe(last.key);
    expect(first).toMatchObject({ waitingPage: { kind: "reading", name: "album.eof" }, hasEnded: false });
    await first.fileTask;
    expect(first.hasEnded).toBe(true);
  });
});
