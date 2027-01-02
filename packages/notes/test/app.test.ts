import { Client, Runtime } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { encodeObject } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it, onTestFinished } from "vitest";
import { notesApp, notesList } from "../src/app.ts";
import { composeNote, noteVersionSchema } from "../src/index.ts";

function clientOfNotes(): Client {
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const { port1, port2 } = new MessageChannel();
  const served = Runtime.open(queryable, notesApp).then((runtime) => runtime.serve(portChannel(port2)));
  const channel = portChannel(port1);
  onTestFinished(async () => {
    channel.close();
    await served;
  });
  return new Client(channel);
}

describe("a client of the notes app", () => {
  it("lists Notes alone, and no action", async () => {
    const client = clientOfNotes();
    expect((await client.lists()).map(({ name }) => name)).toEqual(["Notes"]);
    expect(await client.actions()).toEqual([]);
  });

  it("reads each note it wrote as a row of Notes that holds its latest text, the one revised last at the end", async () => {
    const client = clientOfNotes();
    const [milk, eggs] = [composeNote("milk", 1_000), composeNote("eggs", 2_000)];
    const note = await milk.readLinkedBlob(milk.data.note.link);
    const revisedMilk = encodeObject(noteVersionSchema, { note, text: "milk, bread", at: 3_000 });
    for (const version of [milk, eggs, revisedMilk]) await client.writeRoot(version);

    const { rows, rowCount } = await (await client.snapshot()).pageOf(notesList, -20, 20);
    expect(rowCount).toBe(2);
    expect(rows.map(({ link }) => link)).toEqual([eggs.link, revisedMilk.link]);
  });
});
