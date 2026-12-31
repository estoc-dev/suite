import { createServer, type Server } from "node:http";
import { buffer } from "node:stream/consumers";
import { Closure, DataObject, encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { afterAll, afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";
import { httpTransport as http } from "../src/http.ts";
import {
  MailboxKey,
  mailboxSchema,
  outboundSchema,
  readMailbox,
  UndeliveredMessage,
  undeliveredDispatchSchema,
} from "../src/index.ts";
import { recordedIn } from "./recorded.ts";
import { StoredPost } from "./stored-post.ts";

interface Request {
  readonly method: string | undefined;
  readonly path: string | undefined;
  readonly type: string | undefined;
  readonly body: Uint8Array;
}

const answers: Readonly<Record<string, number>> = { "/inbox": 202, "/moved": 307, "/late-once": 202 };
const requests: Request[] = [];
const server = createServer(async (request, response) => {
  const path = request.url;
  requests.push({
    method: request.method,
    path,
    type: request.headers["content-type"],
    body: new Uint8Array(await buffer(request)),
  });
  if (path === "/silent") return;
  const isTimedOut = path === "/late-once" && requests.filter((each) => each.path === path).length === 1;
  const status = isTimedOut
    ? 408
    : (answers[path ?? ""] ?? Number(/^\/answer\/([0-9]{3})$/.exec(path ?? "")?.[1] ?? 404));
  response.writeHead(status, status === 307 ? { location: "/inbox" } : {}).end();
});
const port = await listen(server);
afterAll(() => close(server));
beforeEach(() => void requests.splice(0));

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(typeof address === "object" && address !== null);
  return address.port;
}

function close(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

const options = { transports: [http] };
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));
const key = bob.publicKey;
const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello, Bob" });
const mailboxWithUrl = (url: string) =>
  encodeObject(mailboxSchema, { key, transport: encodeObject(http.schema, { url }) });
const mailboxTo = (url: string) => readMailbox(mailboxWithUrl(url), options);
const take = () => requests.splice(0);
const mockFetch = () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 202 }));
const postedBy = (fetch: ReturnType<typeof mockFetch>) =>
  fetch.mock.calls.map((call) => new globalThis.Request(...call));
afterEach(() => vi.restoreAllMocks());

async function rejectedAs(sending: Promise<unknown>): Promise<UndeliveredMessage["kind"]> {
  const error = await sending.then(
    () => undefined,
    (error: unknown) => error,
  );
  assert.instanceOf(error, UndeliveredMessage);
  return error.kind;
}

describe("an HTTP mailbox", () => {
  it("takes a message to its url in a POST, sealed so that its key opens it", async () => {
    await (await mailboxTo(`http://127.0.0.1:${port}/inbox`)).send(await Closure.readFrom(hello));
    const [request, ...more] = take();
    expect(more).toEqual([]);
    assert.exists(request);
    expect(request).toMatchObject({ method: "POST", path: "/inbox", type: "application/octet-stream" });
    expect((await bob.open(request.body)).root).toMatchObject({ bytes: hello.bytes });
  });

  it("sends each message with no referrer and no credentials", async () => {
    const fetch = mockFetch();
    const mailbox = await mailboxTo("https://mail.example/alice");
    await mailbox.send(await Closure.readFrom(hello));
    await mailbox.send(await Closure.readFrom(hello));
    const sent = { referrerPolicy: "no-referrer", credentials: "omit" };
    expect(postedBy(fetch)).toMatchObject([sent, sent]);
  });

  it.each<[number, UndeliveredMessage["kind"]]>([
    [404, "gone"],
    [410, "gone"],
    [408, "later"],
    [429, "later"],
    [500, "later"],
    [503, "later"],
    [400, "refused"],
    [413, "refused"],
  ])("rejects a send that the server answers %i as undelivered, %s", async (status, kind) => {
    const mailbox = await mailboxTo(`http://127.0.0.1:${port}/answer/${status}`);
    expect(await rejectedAs(mailbox.send(await Closure.readFrom(hello)))).toBe(kind);
  });

  it("rejects a send that the server redirects as one to send later, and the message goes no further", async () => {
    const mailbox = await mailboxTo(`http://127.0.0.1:${port}/moved`);
    expect(await rejectedAs(mailbox.send(await Closure.readFrom(hello)))).toBe("later");
    expect(take().map(({ path }) => path)).toEqual(["/moved"]);
  });

  it("rejects a send as one to send later when the server gives no answer within the time that the transport sets", async () => {
    const timeoutOf = AbortSignal.timeout.bind(AbortSignal);
    const setDeadline = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeoutOf(50));
    const mailbox = await mailboxTo(`http://127.0.0.1:${port}/silent`);
    expect(await rejectedAs(mailbox.send(await Closure.readFrom(hello)))).toBe("later");
    expect(setDeadline).toHaveBeenCalledWith(30_000);
    expect(take().map(({ path }) => path)).toEqual(["/silent"]);
  });

  it("rejects a send as one to send later when nothing listens at its url", async () => {
    const gone = createServer();
    const closedPort = await listen(gone);
    await close(gone);
    expect(
      await rejectedAs((await mailboxTo(`http://127.0.0.1:${closedPort}/inbox`)).send(await Closure.readFrom(hello))),
    ).toBe("later");
  });
});

describe("a post that an action host commits for, over an HTTP transport", () => {
  it("records a Dispatch that the server timed out on as undelivered, to send later, and the Outbound of a Dispatch that follows it", async () => {
    const backend = new BlobsBackend(nodeMemoryDatabase());
    const queryable = new TableQueryable(new Store(backend), nodeMemoryDatabase());
    const post = new StoredPost(new ActionHost(queryable, Date.now), options);
    const mailbox = mailboxWithUrl(`http://127.0.0.1:${port}/late-once`);
    const dispatch = await post.dispatch(hello, mailbox);
    const undelivered = await post.deliver(dispatch);
    expect(
      new DataObject(await (await queryable.store.readHead()).readObject(undelivered.link), undeliveredDispatchSchema)
        .data,
    ).toEqual({ dispatch: new LinkValue(dispatch.link), kind: "later" });
    expect(await recordedIn(queryable)).toEqual([dispatch.link, undelivered.link].sort());

    const nextDispatch = await post.dispatch(hello, mailbox, dispatch);
    const outbound = await post.deliver(nextDispatch);
    expect(new DataObject(outbound, outboundSchema).data).toEqual({ dispatch: new LinkValue(nextDispatch.link) });
    expect(await recordedIn(queryable)).toEqual(
      [dispatch.link, undelivered.link, nextDispatch.link, outbound.link].sort(),
    );
    const sentRequests = take();
    expect(sentRequests.map(({ path }) => path)).toEqual(["/late-once", "/late-once"]);
    const through = sentRequests.at(-1);
    assert.exists(through);
    expect((await bob.open(through.body)).root.link).toBe(hello.link);
  });
});

describe("an HTTP transport's url", () => {
  it.each([
    "https://mail.example/alice",
    "http://localhost:8080/inbox",
    "http://127.0.0.1",
    "http://[::1]:8080?to=bob",
  ])("may be %s", async (url) => {
    const fetch = mockFetch();
    await (await mailboxTo(url)).send(await Closure.readFrom(hello));
    expect(postedBy(fetch).map(({ url }) => url)).toEqual([new URL(url).href]);
  });

  it.each([
    ["plain http to another machine", "http://mail.example/alice"],
    ["of another scheme", "ftp://mail.example/alice"],
    ["to a host whose name only starts as this machine's", "http://localhost.mail.example/inbox"],
    ["to another host, with this machine's address as the user", "http://127.0.0.1@mail.example/inbox"],
    ["one with a user name, which fetch refuses", "https://bob@mail.example/inbox"],
    ["not a URL", "https://mail example/alice"],
  ])("turns the mailbox back as one that is gone when it is %s", async (_, url) => {
    expect(await rejectedAs(mailboxTo(url))).toBe("gone");
  });
});
