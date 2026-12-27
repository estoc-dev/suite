import { Client, Runtime } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { newRecordStore } from "../../record/test/stores.ts";
import { notesApp, notesList } from "../src/app.ts";
import { reviseNote, writeNote } from "../src/index.ts";

function clientOfNotes(): Client {
  const queryable = new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(notesApp.functions),
  );
  const { port1, port2 } = new MessageChannel();
  const served = new Runtime(queryable, notesApp).serve(portChannel(port2));
  const channel = portChannel(port1);
  onTestFinished(async () => {
    channel.close();
    await served;
  });
  return new Client(channel);
}

describe("a client of the notes app", () => {
  it("lists Notes alone, and the actions that write a note and revise one", async () => {
    const client = clientOfNotes();
    expect((await client.lists()).map(({ name }) => name)).toEqual(["Notes"]);
    expect((await client.actions()).map(({ requestSchema }) => requestSchema.link)).toEqual([
      writeNote.requestSchema.link,
      reviseNote.requestSchema.link,
    ]);
  });

  it("reads each note it wrote as a row of Notes that holds its latest text, the one revised last at the end", async () => {
    vi.useFakeTimers({ now: 1_000, toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    const client = clientOfNotes();
    const writtenMilk = (await client.perform(writeNote, { text: "milk" })).result;
    const milk = writtenMilk.data.note;
    vi.setSystemTime(2_000);
    const eggs = (await client.perform(writeNote, { text: "eggs" })).result.data.note;
    vi.setSystemTime(3_000);
    await client.perform(reviseNote, { note: await writtenMilk.readLinkedBlob(milk.link), text: "milk, bread" });

    const { rows, rowCount } = await (await client.snapshot()).pageOf(notesList, -20, 20);
    expect(rowCount).toBe(2);
    expect(rows.map(({ data }) => [data.note, data.text])).toEqual([
      [eggs, "eggs"],
      [milk, "milk, bread"],
    ]);
  });
});
