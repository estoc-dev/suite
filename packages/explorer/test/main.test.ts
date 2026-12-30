import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Client, type OrderingFieldData } from "@estoc/app";
import { postSchema } from "@estoc/blog";
import { fetchMailboxOffer, openInbox } from "@estoc/carrier";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { createIdentity, generateKey, heldKeys } from "@estoc/keyring";
import { dispatchSchema, MailboxKey, mailboxSchema, outboundSchema, readMailbox, send } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { Closure, DataObject, encodeObject, type Link, LinkValue, objectFitting } from "@estoc/object";
import { identityVersions } from "@estoc/people";
import { arrivalSchema, ascending, FunctionTable, heldBlobSchema, heldBlobs, QueryableSnapshot } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase, nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { socketChannel } from "@estoc/websocket";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { startCarrier } from "../../carrier/test/fixtures.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { explorerApp } from "../src/app.ts";
import { recordedSignatures } from "../src/recorded-signatures.ts";
import { makeTemporaryFolder, note, noteSchema } from "./fixtures.ts";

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
    const blobRows = await new QueryableSnapshot(
      new TableQueryable(store, nodeMemoryDatabase()),
      await store.readHead(),
    ).rowsInOrderOf(heldBlobs.blobRows().orderedBy(ascending("blob")));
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
  const { identities, secretKeys, signatures, signedIdentities } = identityKit;
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agentKey = secretKeys.encode(ed25519, new Uint8Array(32).fill(2));
  const identity = identities.encode(root.publicKey, { agents: [agentKey.key], at: 1 });
  const signedIdentity = await signedIdentities.sign(identity, root);
  const signature = await signatures.sign(note, agentKey.signer, signedIdentity);
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const store = new Store(backend);
    await store.commit({ roots: [agentKey.object], at: 0 });
    await store.commit({ roots: writtenObjectsOf([note], 2), at: 0 });
    await store.commit({ roots: writtenObjectsOf([signature.object], 3), at: 0 });
  } finally {
    backend.close();
  }
  return { agentKey, signedIdentity, signature };
}

async function openInboxAt(origin: string, database: string) {
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const queryable = new TableQueryable(
      new Store(backend),
      nodeMemoryDatabase(),
      new FunctionTable(explorerApp.functions),
    );
    const host = new ActionHost(queryable, Date.now);
    const fetched = (await host.perform(fetchMailboxOffer, encodeObject(fetchMailboxOffer.requestSchema, { origin })))
      .result;
    const offer = await fetched.readLinkedBlob(fetched.data.mailboxOffer.link);
    const { link } = (await host.perform(openInbox, encodeObject(openInbox.requestSchema, { offer }))).result.data
      .mailbox;
    // why: the mailbox is read of its closure, which is in hand once the store is closed.
    const closure = await Closure.readFrom(await (await queryable.store.readHead()).readObject(link));
    return new DataObject(closure.root, mailboxSchema);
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
    const page = await (await new Client(socketChannel(socket)).snapshot()).page("Blobs", 0, 3);
    expect(page).toMatchObject({ start: 0, rowCount: blobs.length });
    expect(page.rows.map((row) => new DataObject(row, heldBlobSchema).data.blob.link)).toEqual(blobs.slice(0, 3));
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
      ["Recorded Dispatches", ["at", "dispatch"]],
      ["Arrivals", ["object"]],
      ["Recorded Identity Versions", ["identifier", "signedIdentity"]],
      ["Recorded Signatures", ["object", "signature"]],
    ]);
    const snapshot = await client.snapshot();
    const { rows } = await snapshot.page("Held Keys", 0, 10);
    expect(rows.map((row) => new DataObject(row, heldKeys.rowSchema).data)).toEqual([
      { key: new LinkValue(agentKey.key.object.link), secretKey: new LinkValue(agentKey.object.link) },
    ]);
    expect(await snapshot.page("Held Mailbox Keys", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await snapshot.page("Recorded Dispatches", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await snapshot.page("Recorded Identity Versions", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    const recorded = await snapshot.page("Recorded Signatures", 0, 10);
    expect(recorded.rows.map((row) => new DataObject(row, recordedSignatures.rowSchema).data.signature.link)).toEqual([
      signature.link,
    ]);
    const arrivals = await snapshot.page("Arrivals", 0, 100);
    expect(arrivals.rows.map((row) => new DataObject(row, arrivalSchema).data.object.link)).toEqual(
      expect.arrayContaining([note.link, noteSchema.link, signature.link, signedIdentity.link]),
    );
    const versions = await snapshot.page("Identity Versions", 0, 10);
    expect(
      versions.rows.map((row) => new DataObject(row, identityVersions.rowSchema).data.signedIdentity.link),
    ).toEqual([signedIdentity.link]);
  });

  it("makes a store at a database path that has none, and performs the actions of the suite on it", async () => {
    const { database, pages } = await makePaths();
    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    expect((await client.actions()).map(({ requestSchema }) => requestSchema.link)).toEqual(
      [generateKey, createIdentity, send, fetchMailboxOffer, openInbox].map(({ requestSchema }) => requestSchema.link),
    );

    const { result, commits } = await client.perform(generateKey, { scheme: ed25519.name });
    const { key } = result.data;
    const heldKeyRows = (await (await client.snapshot()).page("Held Keys", 0, 10)).rows;
    expect(heldKeyRows.map((row) => new DataObject(row, heldKeys.rowSchema).data.key.link)).toEqual([key.link]);
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
    expect(commits).toHaveLength(1);
    expect(await blobsIn(database)).toEqual(expect.arrayContaining([key.link, ...commits]));
  });

  it("records the Outbound of a Dispatch that a mailbox answers for after it is told to stop", async () => {
    const { database, pages } = await makePaths();
    const mailboxServer = createServer((incoming) => void incoming.resume());
    onTestFinished(() => void mailboxServer.close());
    await once(mailboxServer.listen(0, "127.0.0.1"), "listening");
    const address = mailboxServer.address();
    assert(typeof address === "object" && address !== null);
    const { port } = address;
    const transport = encodeObject(httpTransport.schema, { url: `http://127.0.0.1:${port}/` });
    const { publicKey } = await MailboxKey.generate();
    const mailbox = encodeObject(mailboxSchema, { key: publicKey, transport });
    const note = encodeObject(noteSchema, { text: "sent as it stops" });
    const backend = new BlobsBackend(nodeDatabase(database));
    await new Store(backend).commit({
      roots: [mailbox, note],
      at: 0,
    });
    backend.close();

    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const request = { mailbox, root: note };
    const pendingResponse = new Promise<ServerResponse>((resolve) =>
      mailboxServer.once("request", (_, outgoing) => resolve(outgoing)),
    );
    const { dispatch } = (await new Client(socketChannel(socket)).perform(send, request)).result.data;
    const outgoing = await pendingResponse;
    const exitCode = runtime.stop();
    await once(socket, "close");
    outgoing.writeHead(200).end();
    expect(await exitCode).toBe(0);

    const reopened = new BlobsBackend(nodeDatabase(database));
    onTestFinished(() => reopened.close());
    const queryable = new TableQueryable(new Store(reopened), nodeMemoryDatabase());
    const outbounds: unknown[] = [];
    for (const statement of await readRootLinks(queryable)) {
      const outbound = await objectFitting(
        await (await queryable.store.readHead()).readObject(statement),
        outboundSchema,
      );
      if (outbound !== undefined) outbounds.push(outbound.data);
    }
    expect(outbounds).toEqual([{ dispatch: new LinkValue(dispatch.link) }]);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(dispatch.link), dispatchSchema).data.bundle
        .link,
    ).toBe(note.link);
  });

  it("receives what is posted to a mailbox that a carrier opened for its store, with no page asking for it, and stops while its channels to the carrier are open", async () => {
    const { database, pages } = await makePaths();
    const mailbox = await openInboxAt((await startCarrier()).origin, database);
    const runtime = await start([database, pages]);
    const posted = encodeObject(noteSchema, { text: "posted to the mailbox" });
    const destination = await readMailbox(mailbox, { transports: [httpTransport] });
    await destination.send(await Closure.readFrom(posted));

    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    const postedBytes = async () => (await client.readBlob(posted.link).catch(() => undefined))?.bytes;
    await expect.poll(postedBytes, { timeout: 10_000 }).toEqual(posted.bytes);
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
  });

  it("keeps what its lists read of the store in a file beside the database, and shows the same from it when run again", async () => {
    const { database, pages } = await makePaths();
    await writeSignedNote(database);
    async function versionsShown() {
      const runtime = await start([database, pages]);
      const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
      await once(socket, "open");
      const page = await (await new Client(socketChannel(socket)).snapshot()).page("Identity Versions", 0, 10);
      socket.terminate();
      expect(await runtime.stop()).toBe(0);
      return page;
    }
    const filledTables = () => {
      const tables = new DatabaseSync(`${database}-tables`, { readOnly: true });
      try {
        return tables.prepare("SELECT definition, collection FROM filled ORDER BY definition").all();
      } finally {
        tables.close();
      }
    };
    const first = await versionsShown();
    expect(first.rowCount).toBeGreaterThan(0);
    const filled = filledTables();
    expect(filled.length).toBeGreaterThan(0);
    expect(await versionsShown()).toEqual(first);
    expect(filledTables()).toEqual(filled);
  });

  it("says how it is run when it is given no folder of pages", async () => {
    const { database } = await makePaths();
    expect(await run(main, [database])).toEqual({ code: 1, stderr: expect.stringContaining("Usage: main.ts") });
  });
});

const photoSchema = schema("Photo", { caption: string(), image: link() });

async function summarizeSample(database: string) {
  const backend = new BlobsBackend(nodeDatabase(database));
  try {
    const store = new Store(backend);
    const snapshot = await store.readHead();
    const reads = new QueryableSnapshot(new TableQueryable(store, nodeMemoryDatabase()), snapshot);
    const writtenObjects = recordedWrittenObjects.blobsLinkedAt("object");
    return {
      storeName: await snapshot.readName(),
      postCount: await reads.bind(writtenObjects.rowsOf(postSchema)).readRootCount(),
      photoCount: await reads.bind(writtenObjects.rowsOf(photoSchema)).readRootCount(),
      signatureCount: await reads.bind(recordedSignatures).readRootCount(),
    };
  } finally {
    backend.close();
  }
}

describe("sample.ts", { timeout: 20_000 }, () => {
  it("records posts, a photo and a signature as written, and adds nothing when run again", async () => {
    const { database } = await makePaths();
    expect(await run(sample, [database])).toEqual({ code: 0, stderr: "" });
    const summary = await summarizeSample(database);
    expect(summary).toMatchObject({ postCount: 121, photoCount: 1, signatureCount: 1 });
    expect(await run(sample, [database])).toEqual({ code: 0, stderr: "" });
    expect(await summarizeSample(database)).toEqual(summary);
  });
});
