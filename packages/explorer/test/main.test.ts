import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { generateKey, heldKeys } from "@estoc/keyring";
import {
  grant,
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  send,
  sendTo,
  signedIdentityArrivalsView,
} from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { acceptAccountOffer, collect, fetchService, openInbox, recordedSignatures } from "@estoc/mailbox-service";
import { blobsOf, decodeObject, encodeObject, type Link, LinkValue, schemaOf } from "@estoc/object";
import { identityVersions } from "@estoc/people";
import { SqliteBackend, Store, writtenObjectsOf } from "@estoc/store";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { Client, socketChannel } from "../src/index.ts";
import { heldBlobSchema } from "../src/runtime.ts";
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
  const backend = new SqliteBackend({ blobsFile: { path: database } });
  try {
    const links: Link<unknown>[] = [];
    for await (const link of new Store(backend).blobs()) links.push(link);
    return links;
  } finally {
    backend.close();
  }
}

async function makePaths() {
  const folder = await makeTemporaryFolder();
  const pages = join(folder, "pages");
  await mkdir(pages);
  await writeFile(join(pages, "index.html"), "<!doctype html>");
  return { database: join(folder, "store.db"), keptOutcomes: join(folder, "kept.db"), pages };
}

/** Writes `note` and a signature over it by the agent of an identity, and records the key of that agent and when each was written. */
async function writeSignedNote(database: string) {
  const { publish, secretKeys, signatures } = identityKit;
  const root = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
  const agentKey = secretKeys.encode(ed25519, new Uint8Array(32).fill(2));
  const signedIdentity = await publish(root, { agents: [agentKey.signer.key], at: 1 });
  const signature = await signatures.actor(agentKey.signer, signedIdentity, async (inHand) => inHand).sign(note);
  const backend = new SqliteBackend({ blobsFile: { path: database } });
  try {
    const store = new Store(backend);
    await store.record({ statements: [agentKey.link], blobs: agentKey.blobs });
    await store.write({ roots: [note.link], blobs: noteBlobs });
    await store.record(writtenObjectsOf([note.link], 2));
    await store.write({ roots: [signature.link], blobs: signature.blobs });
    await store.record(writtenObjectsOf([signature.link], 3));
  } finally {
    backend.close();
  }
  return { agentKey, signedIdentity, signature };
}

describe("main.ts", { timeout: 20_000 }, () => {
  it("shows the store at its database to a page of the origin it writes, with the pages of its folder", async () => {
    const { database, keptOutcomes, pages } = await makePaths();
    expect(await run(sample, [database])).toEqual({ code: 0, stderr: "" });
    const blobs = await blobsIn(database);
    const runtime = await start([database, keptOutcomes, pages]);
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
    const { database, keptOutcomes, pages } = await makePaths();
    const { agentKey, signedIdentity, signature } = await writeSignedNote(database);
    const runtime = await start([database, keptOutcomes, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    expect((await client.lists()).slice(4).map(({ data }) => [data.name, data.order])).toEqual([
      ["Held Keys", ["key"]],
      ["Identity Versions", ["identifier", "at", "signedIdentity"]],
      ["Held Mailbox Keys", ["key"]],
      ["Mailbox Grants", ["from", "to", "at", "signature"]],
      ["Arrivals of Roots and Signed Identities", ["object", "at"]],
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
    const arrivals = await client.page("Arrivals of Roots and Signed Identities", 0, 10);
    expect(
      arrivals.rows
        .map((bytes) => decodeObject(bytes, signedIdentityArrivalsView.index.rowSchema).data.object.link)
        .sort(),
    ).toEqual([note.link, signature.link, signedIdentity.link].sort());
    const versions = await client.page("Identity Versions", 0, 10);
    expect(
      versions.rows.map((bytes) => decodeObject(bytes, identityVersions.rowSchema).data.signedIdentity.link),
    ).toEqual([signedIdentity.link]);
  });

  it("makes a store at a database path that has none, and performs the actions of the suite on it", async () => {
    const { database, keptOutcomes, pages } = await makePaths();
    const runtime = await start([database, keptOutcomes, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    onTestFinished(() => socket.terminate());
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    expect((await client.actions()).map(({ data }) => data.request.link)).toEqual(
      [generateKey, send, grant, sendTo, fetchService, acceptAccountOffer, openInbox, collect].map(
        ({ requestSchema }) => requestSchema.link,
      ),
    );

    const request = encodeObject(generateKey.requestSchema, { scheme: ed25519.name });
    const { result, commits } = await client.perform(request.bytes);
    const { key } = decodeObject(result, generateKey.resultSchema).data;
    const heldKeyRows = (await client.page("Held Keys", 0, 10)).rows;
    expect(heldKeyRows.map((bytes) => decodeObject(bytes, heldKeys.rowSchema).data.key.link)).toEqual([key.link]);
    socket.terminate();
    expect(await runtime.stop()).toBe(0);
    expect(commits).toHaveLength(1);
    expect(await blobsIn(database)).toEqual(expect.arrayContaining([key.link, ...commits]));
  });

  it("records the Outbound of a bundle that a mailbox answers for after it is told to stop", async () => {
    const { database, keptOutcomes, pages } = await makePaths();
    const mailboxServer = createServer((incoming) => void incoming.resume());
    onTestFinished(() => void mailboxServer.close());
    await once(mailboxServer.listen(0, "127.0.0.1"), "listening");
    const { port } = mailboxServer.address() as AddressInfo;
    const transport = encodeObject(httpTransport.schema, { url: `http://127.0.0.1:${port}/` });
    const { publicKey } = await MailboxKey.fromSecretKey(crypto.getRandomValues(new Uint8Array(32)));
    const mailbox = encodeObject(mailboxSchema, { key: publicKey, transport: new LinkValue(transport.link) });
    const note = encodeObject(noteSchema, { text: "sent as it stops" });
    const backend = new SqliteBackend({ blobsFile: { path: database } });
    await new Store(backend).write({
      roots: [mailbox.link, note.link],
      blobs: [...blobsOf(mailbox), ...blobsOf(transport), ...blobsOf(note)],
    });
    backend.close();

    const runtime = await start([database, keptOutcomes, pages]);
    const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
    await once(socket, "open");
    const request = encodeObject(send.requestSchema, {
      mailbox: new LinkValue(mailbox.link),
      root: new LinkValue(note.link),
    });
    const posted = once(mailboxServer, "request");
    const reply = expect(new Client(socketChannel(socket)).perform(request.bytes)).rejects.toThrow(
      "the channel closed before the reply",
    );
    const [, outgoing] = (await posted) as [unknown, ServerResponse];
    const exitCode = runtime.stop();
    await once(socket, "close");
    outgoing.writeHead(200).end();
    expect(await exitCode).toBe(0);
    await reply;

    const reopened = new SqliteBackend({ blobsFile: { path: database } });
    onTestFinished(() => reopened.close());
    const store = new Store(reopened);
    const outbounds: unknown[] = [];
    for await (const statement of store.records()) {
      const bytes = await store.get(statement);
      assert.exists(bytes);
      if (schemaOf(bytes) === outboundSchema.link) outbounds.push(decodeObject(bytes, outboundSchema).data);
    }
    expect(outbounds).toMatchObject([{ bundle: { link: note.link } }]);
  });

  it("keeps what its lists read of the store in the file it is given, and shows the same from it when run again", async () => {
    const { database, keptOutcomes, pages } = await makePaths();
    await writeSignedNote(database);
    async function arrivalsShown() {
      const runtime = await start([database, keptOutcomes, pages]);
      const socket = new WebSocket(runtime.origin.replace("http", "ws"), { origin: runtime.origin });
      await once(socket, "open");
      const page = await new Client(socketChannel(socket)).page("Arrivals of Roots and Signed Identities", 0, 10);
      socket.terminate();
      expect(await runtime.stop()).toBe(0);
      return page;
    }
    const keptOutcomeCount = () => {
      const kept = new DatabaseSync(keptOutcomes, { readOnly: true });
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

  it.each([
    ["no file of kept outcomes and no folder of pages", 1],
    ["no folder of pages", 2],
  ])("says how it is run when it is given %s", async (_, givenCount) => {
    const { database, keptOutcomes } = await makePaths();
    expect(await run(main, [database, keptOutcomes].slice(0, givenCount))).toEqual({
      code: 1,
      stderr: expect.stringContaining("Usage: main.ts"),
    });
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
