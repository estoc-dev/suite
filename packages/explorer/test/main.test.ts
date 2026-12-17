import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Client, type OrderingFieldData } from "@estoc/app";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { actorFor, createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { MailboxKey, mailboxSchema, outboundSchema, Post, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { acceptAccountOffer, fetchService, openInbox, recordedSignatures, Services } from "@estoc/mailbox-service";
import { blobsOf, DataObject, encodeObject, type Link, LinkValue, readObjectNaming, TaggedObject } from "@estoc/object";
import { identityVersions } from "@estoc/people";
import {
  ascending,
  committedBlobSchema,
  committedBlobs,
  descending,
  FunctionTable,
  QueryableSnapshot,
} from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { earliestArrivals, Tasks, writtenObjectsOf } from "@estoc/task";
import { socketChannel } from "@estoc/websocket";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { startService } from "../../mailbox-service/test/fixtures.ts";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { explorerApp } from "../src/app.ts";
import { makeTemporaryFolder, note, noteBlobs, noteSchema } from "./fixtures.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const sample = fileURLToPath(new URL("../src/sample.ts", import.meta.url));

async function run(script: string, args: readonly string[]) {
  const child = spawn(process.execPath, [script, ...args]);
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(child, "exit");
  return { code, stderr };
}

async function start(args: readonly string[]) {
  const child = spawn(process.execPath, [main, ...args], { stdio: ["ignore", "pipe", "inherit"] });
  onTestFinished(() => void child.kill());
  const line = await new Promise<string>((resolve, reject) => {
    child.stdout.setEncoding("utf8").once("data", resolve);
    child.once("exit", (code) => reject(new Error(`main.ts exited with ${code}`)));
  });
  const [origin] = line.match(/http:\/\/127\.0\.0\.1:\d+/) ?? [];
  assert.exists(origin);
  return {
    origin,
    async stop() {
      child.kill("SIGTERM");
      const [code] = await once(child, "exit");
      return code;
    },
  };
}

async function blobsIn(database: string): Promise<Link<unknown>[]> {
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const store = new Store(backend);
    const blobRows = await new QueryableSnapshot(new TableQueryable(store), await store.snapshot()).rowsInOrderOf(
      committedBlobs.orderedBy(descending("revision"), ascending("blob")),
    );
    return blobRows.map(({ data }) => data.blob.link);
  } finally {
    backend.close();
  }
}

async function makePaths() {
  const folder = await makeTemporaryFolder();
  const pages = join(folder, "pages");
  await mkdir(pages);
  await writeFile(join(pages, "socket.html"), "<!doctype html>");
  return { database: join(folder, "store.db"), pages };
}

async function writeSignedNote(database: string) {
  const { publish, secretKeys, signatures } = identityKit;
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agentKey = secretKeys.encode(ed25519, new Uint8Array(32).fill(2));
  const signedIdentity = await publish(root, { agents: [agentKey.signer.key], at: 1 });
  const signature = await signatures.sign(note, agentKey.signer, signedIdentity);
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const store = new Store(backend);
    await store.commit({ statements: [agentKey.link], blobs: agentKey.blobs });
    await store.commit({ roots: [note.link], blobs: noteBlobs });
    await store.commit(writtenObjectsOf([note.link], 2));
    await store.commit({ roots: [signature.link], blobs: signature.blobs });
    await store.commit(writtenObjectsOf([signature.link], 3));
  } finally {
    backend.close();
  }
  return { agentKey, signedIdentity, signature };
}

async function openInboxAt(origin: string, database: string, signedIdentity: Link<unknown>) {
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const queryable = new TableQueryable(new Store(backend), new FunctionTable(explorerApp.functions));
    const tasks = new Tasks(queryable, Date.now);
    const {
      accountOffers: [accountOffer],
      mailboxOffers: [mailboxOffer],
    } = await new Services(tasks).fetch(origin);
    assert.exists(accountOffer);
    assert.exists(mailboxOffer);
    const actor = await actorFor(signedIdentity, await tasks.reading());
    await accountOffer.accept(actor);
    const post = new Post(tasks, { transports: [httpTransport] });
    const { mailbox } = await post.openInbox((publicKey) => mailboxOffer.open(actor, publicKey));
    return { mailbox, blobs: [...(await queryable.store.closure(mailbox)).blobs.values()] };
  } finally {
    backend.close();
  }
}

describe("main.ts", { timeout: 20_000 }, () => {
  it("shows the store at its database to a page of the origin it writes, with the pages of its folder", async () => {
    const { database, pages } = await makePaths();
    await writeSignedNote(database);
    const blobs = await blobsIn(database);
    const runtime = await start([database, pages]);
    expect(await (await fetch(runtime.origin)).text()).toBe("<!doctype html>");
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const page = await new Client(socketChannel(socket)).page("Blobs", 0, 3);
    expect(page).toMatchObject({ start: 0, rowCount: blobs.length });
    expect(page.rows.map((row) => new DataObject(new TaggedObject(row), committedBlobSchema).data.blob.link)).toEqual(
      blobs.slice(0, 3),
    );
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
  });

  it("shows the indexes of the suite, each under its name and in its order, with the rows of what the store holds", async () => {
    const { database, pages } = await makePaths();
    const { agentKey, signedIdentity, signature } = await writeSignedNote(database);
    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    const fieldsAscending = (order: readonly OrderingFieldData[]) =>
      order.map(({ field, isDescending }) => {
        expect(isDescending).toBe(false);
        return field;
      });
    expect((await client.lists()).slice(4).map(({ name, order }) => [name, fieldsAscending(order)])).toEqual([
      ["Held Keys", ["key"]],
      ["Identity Versions", ["identifier", "at", "signedIdentity"]],
      ["Held Mailbox Keys", ["key"]],
      ["Recorded Outbounds", ["at", "bundle", "mailbox"]],
      ["Earliest Arrivals", ["object"]],
      ["Locations", ["identifier", "at", "service"]],
      ["Acknowledgements", ["acceptance", "acknowledgement"]],
      ["Opened Mailboxes", ["transport", "acknowledgement"]],
      ["Recorded Identity Versions", ["identifier", "signedIdentity"]],
      ["Recorded Signatures", ["object", "signature"]],
    ]);
    const { rows } = await client.page("Held Keys", 0, 10);
    expect(rows.map((row) => new DataObject(new TaggedObject(row), heldKeys.rowSchema).data)).toEqual([
      { key: new LinkValue(agentKey.key.link), secretKey: new LinkValue(agentKey.link) },
    ]);
    expect(await client.page("Held Mailbox Keys", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Recorded Outbounds", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Locations", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Acknowledgements", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Opened Mailboxes", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Recorded Identity Versions", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    const recorded = await client.page("Recorded Signatures", 0, 10);
    expect(
      recorded.rows.map(
        (row) => new DataObject(new TaggedObject(row), recordedSignatures.rowSchema).data.signature.link,
      ),
    ).toEqual([signature.link]);
    const arrivals = await client.page("Earliest Arrivals", 0, 100);
    expect(
      arrivals.rows.map((row) => new DataObject(new TaggedObject(row), earliestArrivals.rowSchema).data.object.link),
    ).toEqual(expect.arrayContaining([note.link, noteSchema.link, signature.link, signedIdentity.link]));
    const versions = await client.page("Identity Versions", 0, 10);
    expect(
      versions.rows.map(
        (row) => new DataObject(new TaggedObject(row), identityVersions.rowSchema).data.signedIdentity.link,
      ),
    ).toEqual([signedIdentity.link]);
  });

  it("makes a store at a database path that has none, and performs the actions of the suite on it", async () => {
    const { database, pages } = await makePaths();
    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    expect((await client.actions()).map(({ request }) => request.link)).toEqual(
      [generateKey, createIdentity, send, fetchService, acceptAccountOffer, openInbox].map(
        ({ requestSchema }) => requestSchema.link,
      ),
    );

    const { result, commits } = await client.perform(generateKey, { scheme: ed25519.name });
    const { key } = result.data;
    const heldKeyRows = (await client.page("Held Keys", 0, 10)).rows;
    expect(heldKeyRows.map((row) => new DataObject(new TaggedObject(row), heldKeys.rowSchema).data.key.link)).toEqual([
      key.link,
    ]);
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
    expect(commits).toHaveLength(1);
    expect(await blobsIn(database)).toEqual(expect.arrayContaining([key.link, ...commits]));
  });

  it("records the Outbound of a bundle that a mailbox answers for after it is told to stop", async () => {
    const { database, pages } = await makePaths();
    const mailboxServer = createServer((incoming) => void incoming.resume());
    onTestFinished(() => void mailboxServer.close());
    await once(mailboxServer.listen(0, "127.0.0.1"), "listening");
    const address = mailboxServer.address();
    assert(typeof address === "object" && address !== null);
    const { port } = address;
    const transport = encodeObject(httpTransport.schema, { url: `http://127.0.0.1:${port}/` });
    const { publicKey } = await MailboxKey.fromSecretKey(crypto.getRandomValues(new Uint8Array(32)));
    const mailbox = encodeObject(mailboxSchema, { key: publicKey, transport: new LinkValue(transport.link) });
    const note = encodeObject(noteSchema, { text: "sent as it stops" });
    const backend = new BlobsBackend(nodeDatabase(database));
    await new Store(backend).commit({
      roots: [mailbox.link, note.link],
      blobs: [...blobsOf(mailbox), ...blobsOf(transport), ...blobsOf(note)],
    });
    backend.close();

    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const request = { mailbox: new LinkValue(mailbox.link), root: new LinkValue(note.link) };
    const pendingResponse = new Promise<ServerResponse>((resolve) =>
      mailboxServer.once("request", (_, outgoing) => resolve(outgoing)),
    );
    const reply = expect(new Client(socketChannel(socket)).perform(send, request)).rejects.toThrow(
      "the channel closed before the reply",
    );
    const outgoing = await pendingResponse;
    const exitCode = runtime.stop();
    await once(socket, "close");
    outgoing.writeHead(200).end();
    expect(await exitCode).toBe(0);
    await reply;

    const reopened = new BlobsBackend(nodeDatabase(database));
    onTestFinished(() => reopened.close());
    const queryable = new TableQueryable(new Store(reopened));
    const outbounds: unknown[] = [];
    for (const statement of await recordedStatementsIn(queryable)) {
      const outbound = await readObjectNaming(queryable.store, statement, outboundSchema);
      if (outbound !== undefined) outbounds.push(outbound.data);
    }
    expect(outbounds).toMatchObject([{ bundle: { link: note.link } }]);
  });

  it("receives what is posted to a mailbox that a service opened for its store, with no page asking for it, and stops while its channels to the service are open", async () => {
    const { database, pages } = await makePaths();
    const { signedIdentity } = await writeSignedNote(database);
    const { mailbox, blobs } = await openInboxAt((await startService()).origin, database, signedIdentity.link);
    const runtime = await start([database, pages]);
    const posted = encodeObject(noteSchema, { text: "posted to the mailbox" });
    const sender = new TableQueryable(new Store(new BlobsBackend(nodeDatabase())));
    await sender.store.commit({ roots: [mailbox, posted.link], blobs: [...blobs, ...blobsOf(posted)] });
    const outbox = await new Post(new Tasks(sender, Date.now), { transports: [httpTransport] }).outbox(mailbox);
    await outbox.send(posted.link);

    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    await expect.poll(() => client.get(posted.link), { timeout: 10_000 }).toMatchObject({ bytes: posted.bytes });
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
  });

  it("keeps what its lists read of the store in a file beside the database, and shows the same from it when run again", async () => {
    const { database, pages } = await makePaths();
    await writeSignedNote(database);
    async function arrivalsShown() {
      const runtime = await start([database, pages]);
      const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
      await once(socket, "open");
      const page = await new Client(socketChannel(socket)).page("Earliest Arrivals", 0, 10);
      socket.terminate();
      expect(await runtime.stop()).toBe(0);
      return page;
    }
    const filledTables = () => {
      const tables = new DatabaseSync(`${database}-tables`, { readOnly: true });
      try {
        return tables.prepare("SELECT definition, revision FROM filled ORDER BY definition").all();
      } finally {
        tables.close();
      }
    };
    const first = await arrivalsShown();
    expect(first.rowCount).toBeGreaterThan(0);
    const filled = filledTables();
    expect(filled.length).toBeGreaterThan(0);
    expect(await arrivalsShown()).toEqual(first);
    expect(filledTables()).toEqual(filled);
  });

  it("says how it is run when it is given no folder of pages", async () => {
    const { database } = await makePaths();
    expect(await run(main, [database])).toEqual({ code: 1, stderr: expect.stringContaining("Usage: main.ts") });
  });
});

describe("sample.ts", { timeout: 20_000 }, () => {
  it("writes posts, a photo and the records of them, and adds nothing when run again", async () => {
    const { database } = await makePaths();
    expect(await run(sample, [database])).toEqual({ code: 0, stderr: "" });
    const blobs = await blobsIn(database);
    expect(blobs.length).toBeGreaterThan(400);
    expect(await run(sample, [database])).toEqual({ code: 0, stderr: "" });
    expect(await blobsIn(database)).toEqual(blobs);
  });
});
