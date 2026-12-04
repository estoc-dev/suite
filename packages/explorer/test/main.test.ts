import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Client, heldBlobSchema } from "@estoc/app";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { actorFor, generateKey, heldKeys } from "@estoc/keyring";
import {
  grant,
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  Post,
  receive,
  send,
  sendTo,
  signedIdentityArrivals,
} from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { acceptAccountOffer, fetchService, openInbox, recordedSignatures, Services } from "@estoc/mailbox-service";
import { blobsOf, decodeObject, encodeObject, type Link, LinkValue, readObjectNaming } from "@estoc/object";
import { identityVersions } from "@estoc/people";
import { FunctionTable, recordedStatements, SqliteBackend, Store, Tasks, writtenObjectsOf } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { socketChannel } from "@estoc/websocket";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { explorerApp } from "../src/app.ts";
import { makeTemporaryFolder, note, noteBlobs, noteSchema } from "./fixtures.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const sample = fileURLToPath(new URL("../src/sample.ts", import.meta.url));
const mailboxServiceMain = fileURLToPath(new URL("../../mailbox-service/src/main.ts", import.meta.url));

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
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
  try {
    return await (await new Store(backend).snapshot()).members();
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
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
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

async function startMailboxService(): Promise<string> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    MAILBOX_ORIGIN: origin,
    MAILBOX_DATABASE: join(await makeTemporaryFolder(), "service.db"),
    MAILBOX_PORT: String(port),
  };
  const setUp = spawn(process.execPath, [mailboxServiceMain, "setup"], { env, stdio: ["ignore", "ignore", "inherit"] });
  expect(await once(setUp, "exit")).toEqual([0, null]);
  const service = spawn(process.execPath, [mailboxServiceMain], { env, stdio: ["ignore", "pipe", "inherit"] });
  onTestFinished(() => void service.kill());
  await once(service.stdout, "data");
  return origin;
}

async function openInboxAt(origin: string, database: string, signedIdentity: Link<unknown>) {
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
  try {
    const store = new Store(backend, new FunctionTable(explorerApp.functions));
    const tasks = new Tasks(store, Date.now);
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
    return { mailbox, blobs: [...(await store.closure(mailbox)).values()] };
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
    const page = await new Client(socketChannel(socket)).page("Blobs", -3, 3);
    expect(page).toMatchObject({ start: blobs.length - 3, rowCount: blobs.length, blobCount: blobs.length });
    expect(page.rows.map((bytes) => decodeObject(bytes, heldBlobSchema).data.blob.link)).toEqual(blobs.slice(-3));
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
    expect((await client.lists()).slice(4).map(({ data }) => [data.name, data.order])).toEqual([
      ["Held Keys", ["key"]],
      ["Identity Versions", ["identifier", "at", "signedIdentity"]],
      ["Held Mailbox Keys", ["key"]],
      ["Mailbox Grants", ["from", "to", "at", "signature"]],
      ["Earliest Arrivals of Roots and Signed Identities", ["object"]],
      ["Locations", ["identifier", "at", "service"]],
      ["Acknowledgements", ["acceptance", "acknowledgement"]],
      ["Opened Mailboxes", ["transport", "acknowledgement"]],
      ["Recorded Identity Versions", ["identifier", "signedIdentity"]],
      ["Recorded Signatures", ["object", "signature"]],
    ]);
    const { rows } = await client.page("Held Keys", 0, 10);
    expect(rows.map((bytes) => decodeObject(bytes, heldKeys.rowSchema).data)).toEqual([
      { key: new LinkValue(agentKey.key.link), secretKey: new LinkValue(agentKey.link) },
    ]);
    expect(await client.page("Held Mailbox Keys", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Mailbox Grants", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Locations", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Acknowledgements", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Opened Mailboxes", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    expect(await client.page("Recorded Identity Versions", 0, 10)).toMatchObject({ rowCount: 0, rows: [] });
    const recorded = await client.page("Recorded Signatures", 0, 10);
    expect(recorded.rows.map((bytes) => decodeObject(bytes, recordedSignatures.rowSchema).data.signature.link)).toEqual(
      [signature.link],
    );
    const arrivals = await client.page("Earliest Arrivals of Roots and Signed Identities", 0, 10);
    expect(
      arrivals.rows.map((bytes) => decodeObject(bytes, signedIdentityArrivals.rowSchema).data.object.link).sort(),
    ).toEqual([note.link, signature.link, signedIdentity.link].sort());
    const versions = await client.page("Identity Versions", 0, 10);
    expect(
      versions.rows.map((bytes) => decodeObject(bytes, identityVersions.rowSchema).data.signedIdentity.link),
    ).toEqual([signedIdentity.link]);
  });

  it("makes a store at a database path that has none, and performs the actions of the suite on it", async () => {
    const { database, pages } = await makePaths();
    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    expect((await client.actions()).map(({ data }) => data.request.link)).toEqual(
      [generateKey, send, grant, sendTo, fetchService, acceptAccountOffer, openInbox, receive].map(
        ({ requestSchema }) => requestSchema.link,
      ),
    );

    const { result, commits } = await client.perform(generateKey, { scheme: ed25519.name });
    const { key } = result.data;
    const heldKeyRows = (await client.page("Held Keys", 0, 10)).rows;
    expect(heldKeyRows.map((bytes) => decodeObject(bytes, heldKeys.rowSchema).data.key.link)).toEqual([key.link]);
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
    const { port } = mailboxServer.address() as AddressInfo;
    const transport = encodeObject(httpTransport.schema, { url: `http://127.0.0.1:${port}/` });
    const { publicKey } = await MailboxKey.fromSecretKey(crypto.getRandomValues(new Uint8Array(32)));
    const mailbox = encodeObject(mailboxSchema, { key: publicKey, transport: new LinkValue(transport.link) });
    const note = encodeObject(noteSchema, { text: "sent as it stops" });
    const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
    await new Store(backend).commit({
      roots: [mailbox.link, note.link],
      blobs: [...blobsOf(mailbox), ...blobsOf(transport), ...blobsOf(note)],
    });
    backend.close();

    const runtime = await start([database, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const request = { mailbox: new LinkValue(mailbox.link), root: new LinkValue(note.link) };
    const posted = once(mailboxServer, "request");
    const reply = expect(new Client(socketChannel(socket)).perform(send, request)).rejects.toThrow(
      "the channel closed before the reply",
    );
    const [, outgoing] = (await posted) as [unknown, ServerResponse];
    const exitCode = runtime.stop();
    await once(socket, "close");
    outgoing.writeHead(200).end();
    expect(await exitCode).toBe(0);
    await reply;

    const reopened = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
    onTestFinished(() => reopened.close());
    const store = new Store(reopened);
    const outbounds: unknown[] = [];
    for (const statement of await recordedStatements.boundTo(await store.snapshot()).members()) {
      const outbound = await readObjectNaming(store, statement, outboundSchema);
      if (outbound !== undefined) outbounds.push(outbound.data);
    }
    expect(outbounds).toMatchObject([{ bundle: { link: note.link } }]);
  });

  it("receives what is posted to a mailbox that a service opened for its store, with no page asking for it, and stops while its channels to the service are open", async () => {
    const { database, pages } = await makePaths();
    const { signedIdentity } = await writeSignedNote(database);
    const { mailbox, blobs } = await openInboxAt(await startMailboxService(), database, signedIdentity.link);
    const runtime = await start([database, pages]);
    const posted = encodeObject(noteSchema, { text: "posted to the mailbox" });
    const sender = new Store(new SqliteBackend(nodeDatabases()));
    await sender.commit({ roots: [mailbox, posted.link], blobs: [...blobs, ...blobsOf(posted)] });
    const outbox = await new Post(new Tasks(sender, Date.now), { transports: [httpTransport] }).outbox(mailbox);
    await outbox.send(posted.link);

    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    await expect.poll(() => client.get(posted.link), { timeout: 10_000 }).toEqual(posted.bytes);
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
      const page = await new Client(socketChannel(socket)).page(
        "Earliest Arrivals of Roots and Signed Identities",
        0,
        10,
      );
      socket.terminate();
      expect(await runtime.stop()).toBe(0);
      return page;
    }
    const keptOutcomeCount = () => {
      const kept = new DatabaseSync(`${database}-outcomes`, { readOnly: true });
      try {
        return kept.prepare("SELECT count(*) AS outcomeCount FROM outcomes").get()?.outcomeCount;
      } finally {
        kept.close();
      }
    };
    const first = await arrivalsShown();
    expect(first.rowCount).toBe(3);
    const outcomeCount = keptOutcomeCount();
    expect(outcomeCount).toBeGreaterThan(0);
    expect(await arrivalsShown()).toEqual(first);
    expect(keptOutcomeCount()).toBe(outcomeCount);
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
