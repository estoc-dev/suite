import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Client, Runtime } from "@estoc/app";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { socketChannel } from "@estoc/websocket";
import { describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { serve } from "../src/node.ts";
import { makeTemporaryFolder, note } from "./fixtures.ts";

async function startServer() {
  const folder = await makeTemporaryFolder();
  const pages = join(folder, "pages");
  await mkdir(join(pages, "assets"), { recursive: true });
  await writeFile(join(pages, "socket.html"), "<!doctype html>");
  await writeFile(join(pages, "index.html"), "<!doctype html><title>Another</title>");
  await writeFile(join(pages, "assets", "page.js"), "export {};");
  await writeFile(join(pages, "assets", "font.woff2"), "a font");
  await writeFile(join(folder, "beside.txt"), "beside the pages");
  const queryable = new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  await wrappedStoreOf(queryable.store).commit({ roots: [note] });
  const server = await serve(new Runtime(queryable, { lists: [], actions: [], triggers: [], functions: [] }), pages, 0);
  onTestFinished(() => server.close());
  return server;
}

function openSocket(origin: string, pageOrigin: string | undefined): WebSocket {
  const socket = new WebSocket(origin.replace("http", "ws"), pageOrigin === undefined ? {} : { origin: pageOrigin });
  onTestFinished(() => socket.terminate());
  return socket;
}

describe("serve", () => {
  it.each([
    ["/", "<!doctype html>", "text/html; charset=utf-8"],
    ["/socket.html", "<!doctype html>", "text/html; charset=utf-8"],
    ["/index.html", "<!doctype html><title>Another</title>", "text/html; charset=utf-8"],
    ["/assets/page.js", "export {};", "text/javascript; charset=utf-8"],
    ["/assets/font.woff2", "a font", "application/octet-stream"],
  ])("gives %s of its folder", async (path, text, mediaType) => {
    const { origin } = await startServer();
    const response = await fetch(`${origin}${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(mediaType);
    expect(await response.text()).toBe(text);
  });

  it.each(["/absent.html", "/assets", "/..%2fbeside.txt", "/assets/..%2f..%2fbeside.txt", "/%"])(
    "answers 404 for %s, which names no file of its folder",
    async (path) => {
      const { origin } = await startServer();
      expect((await fetch(`${origin}${path}`)).status).toBe(404);
    },
  );

  it("gives a channel to its runtime over a WebSocket that a page of its origin opens", async () => {
    const { origin } = await startServer();
    const socket = openSocket(origin, origin);
    await once(socket, "open");
    expect((await new Client(socketChannel(socket)).readBlob(note.link)).bytes).toEqual(note.bytes);
  });

  it.each<[string, (origin: string) => string | undefined]>([
    ["a page of another origin", () => "http://example.com"],
    ["a page that reached it under another name", (origin) => origin.replace("127.0.0.1", "localhost")],
    ["what names no origin", () => undefined],
  ])("refuses a WebSocket that %s opens", async (_, pageOriginOf) => {
    const { origin } = await startServer();
    await expect(once(openSocket(origin, pageOriginOf(origin)), "open")).rejects.toThrow(
      "Unexpected server response: 403",
    );
  });

  it("closes the channels that are open when it closes", async () => {
    const server = await startServer();
    const socket = openSocket(server.origin, server.origin);
    await once(socket, "open");
    const client = new Client(socketChannel(socket));
    await Promise.all([once(socket, "close"), server.close()]);
    await expect(client.lists()).rejects.toThrow("the channel is closed");
  });
});
