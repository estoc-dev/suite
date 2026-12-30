import { setImmediate } from "node:timers/promises";
import { DataObject, type Link } from "@estoc/object";
import { heldBlobSchema } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { Client, listedAction, type PagedSnapshot, Runtime } from "../src/index.ts";
import {
  annotate,
  appListing,
  backendWithFailingRevisions,
  channelEnds,
  emptyQueryable,
  lateNote,
  note,
  noteSchema,
  queryableOfNote,
  queryableOfNoteWithHeadWaitStart,
  readHeadName,
  readStoreObject,
  tellTime,
  writeThenFail,
} from "./fixtures.ts";

function pageOf(runtime: Runtime): { client: Client; isDoneServing: Promise<void>; close(): void } {
  const [pageEnd, runtimeEnd] = channelEnds();
  return { client: new Client(pageEnd), isDoneServing: runtime.serve(runtimeEnd), close: () => pageEnd.close() };
}

async function blobsOf(snapshot: PagedSnapshot) {
  const { rows } = await snapshot.page("Blobs", 0, 20);
  return rows.map((row) => new DataObject(row, heldBlobSchema).data.blob);
}

describe("a page that asks its runtime for a head other than the one named", () => {
  it("is given a snapshot of the head at once where the head has another name", async () => {
    const queryable = emptyQueryable();
    await queryable.store.commit({ roots: [noteSchema] });
    const earlierName = await readHeadName(queryable);
    await queryable.store.commit({ roots: [note] });
    const { client } = pageOf(new Runtime(queryable, appListing()));
    const headName = await readHeadName(queryable);

    const names: Link<unknown>[] = [];
    for (const name of [earlierName, note.link]) names.push((await client.readHeadOtherThan(name)).name);
    expect(names).toEqual([headName, headName]);
  });

  it("is given a snapshot of the head once an action that another page had performed wrote, of which it reads what the action wrote", async () => {
    const runtime = new Runtime(await queryableOfNote(), appListing([], [listedAction(annotate)]));
    const [writer, reader] = [pageOf(runtime), pageOf(runtime)];
    const readSnapshot = await reader.client.snapshot();
    const otherHead = reader.client.readHeadOtherThan(readSnapshot.name);

    const { result } = await writer.client.perform(annotate, { note, text: "seen" });
    const otherSnapshot = await otherHead;
    expect(otherSnapshot.name).toBe((await writer.client.snapshot()).name);
    expect(otherSnapshot.name).not.toBe(readSnapshot.name);
    expect(await blobsOf(readSnapshot)).not.toContainEqual(result.data.annotation);
    expect(await blobsOf(otherSnapshot)).toContainEqual(result.data.annotation);
    expect((await readStoreObject(reader.client, result.data.annotation.link, noteSchema)).data.text).toBe("seen");
  });

  it("is given a snapshot of the head once an action wrote and then failed", async () => {
    const runtime = new Runtime(emptyQueryable(), appListing([], [listedAction(writeThenFail)]));
    const { client } = pageOf(runtime);
    const { name } = await client.snapshot();
    const otherHead = client.readHeadOtherThan(name);
    await expect(client.perform(writeThenFail, {})).rejects.toThrow("the action failed after it wrote");
    expect((await otherHead).name).toBe((await client.snapshot()).name);
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("is given a snapshot of the head once a batch is committed to the store and not by an action", async () => {
    const queryable = await queryableOfNote();
    const { client } = pageOf(new Runtime(queryable, appListing()));
    const { name } = await client.snapshot();
    const otherHead = client.readHeadOtherThan(name);
    await queryable.store.commit({ roots: [lateNote] });
    expect((await otherHead).name).toBe(await readHeadName(queryable));
    expect((await client.readBlob(lateNote.link)).bytes).toEqual(lateNote.bytes);
  });

  it("waits while an action that wrote nothing is performed for it, and is given a snapshot of the head once one wrote", async () => {
    const actions = [listedAction(tellTime.boundTo({ clock: () => 9_000 })), listedAction(annotate)];
    const { client } = pageOf(new Runtime(await queryableOfNote(), appListing([], actions)));
    const { name } = await client.snapshot();
    let otherName: Link<unknown> | undefined;
    const otherHead = client.readHeadOtherThan(name).then((snapshot) => {
      otherName = snapshot.name;
    });

    await client.perform(tellTime, {});
    await setImmediate();
    expect(otherName).toBeUndefined();
    await client.perform(annotate, { note, text: "seen" });
    await otherHead;
    expect(otherName).toBe((await client.snapshot()).name);
  });

  it("is refused where the head is not read, and is given a snapshot of the head once it is", async () => {
    const { backend, failRevisions, mendRevisions } = backendWithFailingRevisions();
    const runtime = new Runtime(await queryableOfNote(backend), appListing([], [listedAction(annotate)]));
    const { client } = pageOf(runtime);
    const { name } = await client.snapshot();
    failRevisions();
    await expect(client.readHeadOtherThan(name)).rejects.toThrow("the blobs gave no revision");
    mendRevisions();

    const otherHead = client.readHeadOtherThan(name);
    await client.perform(annotate, { note, text: "seen" });
    expect((await otherHead).name).toBe((await client.snapshot()).name);
  });

  it("is refused once its channel closes, which the runtime is then done with, and the runtime performs for the others", async () => {
    const { queryable, headWaitStart } = await queryableOfNoteWithHeadWaitStart();
    const runtime = new Runtime(queryable, appListing([], [listedAction(annotate)]));
    const waiting = pageOf(runtime);
    const { name } = await waiting.client.snapshot();
    const otherHead = expect(waiting.client.readHeadOtherThan(name)).rejects.toThrow(
      "the channel closed before the reply",
    );
    await headWaitStart;
    waiting.close();
    await otherHead;
    await waiting.isDoneServing;

    const page = pageOf(runtime);
    const laterHead = page.client.readHeadOtherThan(name);
    await page.client.perform(annotate, { note, text: "seen" });
    expect((await laterHead).name).toBe((await page.client.snapshot()).name);
  });
});
