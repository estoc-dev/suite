import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { linkOf } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { type KeptOutcomes, MemoryKeptOutcomes } from "../src/index.ts";
import { SqliteKeptOutcomes } from "../src/sqlite.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);
const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));
const [mapping, otherMapping] = [linkOf(utf8("mapping")), linkOf(utf8("other mapping"))];
const [input, otherInput] = [linkOf(utf8("input")), linkOf(utf8("other input"))];

async function openInTemporaryFolder(): Promise<KeptOutcomes> {
  const folder = await mkdtemp(join(tmpdir(), "kept-outcomes-"));
  const keptOutcomes = new SqliteKeptOutcomes(join(folder, "outcomes.db"));
  onTestFinished(async () => {
    keptOutcomes.close();
    await rm(folder, { recursive: true });
  });
  return keptOutcomes;
}

describe.each([
  { name: "a MemoryKeptOutcomes", open: async (): Promise<KeptOutcomes> => new MemoryKeptOutcomes() },
  { name: "a SqliteKeptOutcomes", open: openInTemporaryFolder },
])("$name", ({ open }) => {
  it("gives back the outcome kept for a mapping and an input, and nothing for another of either", async () => {
    const keptOutcomes = await open();
    await keptOutcomes.keep(mapping, input, utf8("outcome"), new Map());
    expect(await keptOutcomes.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    expect(await keptOutcomes.outcomeOf(otherMapping, input)).toBeUndefined();
    expect(await keptOutcomes.outcomeOf(mapping, otherInput)).toBeUndefined();
    expect(await keptOutcomes.outcomeOf(input, mapping)).toBeUndefined();
  });

  it("gives back the rows kept with an outcome, and nothing for a link it was not given", async () => {
    const keptOutcomes = await open();
    const rows = blobsOf("one", "two");
    await keptOutcomes.keep(mapping, input, utf8("outcome"), rows);
    for (const [link, bytes] of rows) expect(await keptOutcomes.rowAt(link)).toEqual(bytes);
    expect(await keptOutcomes.rowAt(linkOf(utf8("three")))).toBeUndefined();
    expect(await keptOutcomes.rowAt(mapping)).toBeUndefined();
  });

  it("gives the outcome last kept for a mapping and an input, with its rows", async () => {
    const keptOutcomes = await open();
    const laterRows = blobsOf("two", "three");
    await keptOutcomes.keep(mapping, input, utf8("outcome"), blobsOf("one", "two"));
    await keptOutcomes.keep(mapping, input, utf8("later outcome"), laterRows);
    expect(await keptOutcomes.outcomeOf(mapping, input)).toEqual(utf8("later outcome"));
    for (const [link, bytes] of laterRows) expect(await keptOutcomes.rowAt(link)).toEqual(bytes);
  });
});
