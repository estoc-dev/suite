import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import { Lineage, readLineage } from "../src/index.ts";

const note = schema("Note", { text: string() });
const first = encodeObject(note, { text: "first" });
const second = encodeObject(note, { text: "second" });

describe("a lineage written to a store", () => {
  it("is read from its head, back to its first node", async () => {
    const store = new Store(new BlobsBackend(nodeMemoryDatabase()));
    const lineage = Lineage.startingWith(first).appending(second);
    await store.commit([lineage.object]);
    const loadedLineage = await readLineage(await (await store.readHead()).readObject(lineage.link));
    expect(loadedLineage.first.link).toBe(lineage.first.link);
    expect(loadedLineage.items).toEqual([first.link, second.link]);
  });
});
