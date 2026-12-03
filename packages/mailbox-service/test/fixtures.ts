import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CurveScheme,
  ed25519,
  eip191,
  loadIdentity,
  type SignedIdentityObject,
  type Signer,
  SoftwareSigner,
  solanaOffchain,
} from "@estoc/identity";
import type { Keyring } from "@estoc/keyring";
import { encodeObject, type Link, LinkValue, linkOf, readObjectNaming } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import {
  arrivalFunctions,
  FunctionTable,
  type Reading,
  recordedStatements,
  SqliteBackend,
  Store,
  Tasks,
  writtenObjectSchema,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, onTestFinished } from "vitest";
import { type Accounts, MemoryAccounts } from "../src/accounts.ts";
import { type MailboxTerms, mailboxServiceFunctions, type ServiceData, serviceSchema } from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { type Handler, serve } from "../src/node.ts";
import { loadMailboxService, type MailboxService } from "../src/server.ts";
import { SetUpNotaryTask } from "../src/set-up-notary-task.ts";
import type { Socket } from "../src/socket.ts";

export const schemes: readonly CurveScheme[] = [ed25519, eip191, solanaOffchain];
export const signer = (scheme: CurveScheme, fill: number) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));

export const memoryStore = (backend = new SqliteBackend(nodeDatabases())): Store =>
  new Store(backend, new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]));

export function bytesOf({ link, blobs }: { readonly link: Link<unknown>; readonly blobs: readonly Uint8Array[] }) {
  const bytes = blobs.find((each) => linkOf(each) === link);
  if (bytes === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return bytes;
}

export async function writtenObjectsIn(store: Store): Promise<Link<never>[]> {
  const links: Link<never>[] = [];
  for (const statement of await recordedStatements.boundTo(await store.snapshot()).members()) {
    const writtenObject = await readObjectNaming(store, statement, writtenObjectSchema);
    if (writtenObject !== undefined) links.push(writtenObject.data.object.link as Link<never>);
  }
  return links;
}

export async function dataOf<T>(rows: AsyncIterable<{ readonly data: T }>): Promise<T[]> {
  const all: T[] = [];
  for await (const { data } of rows) all.push(data);
  return all;
}

export async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "mailbox-service-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "service.db");
}

// why: a kit of its own, as a process apart from the service has, so the service has verified
// nothing that the tests sign before it reads it.
const kit = loadIdentity(schemes);
export const { keys, identities, signedIdentities, signatures, publish } = kit;

export const keyringOf = (by: Signer): Pick<Keyring, "signerFor"> => ({
  signerFor: async (key) => (key === keys.encode(by.key).link ? by : undefined),
});

export const tasksAt = (store: Store, at = 0): Tasks => new Tasks(store, () => at);

export const readingOf = (store: Store, at = 0): Promise<Reading> => new Tasks(store, () => at).reading();

export const actorSigningBy = (by: Signer, signedIdentity: SignedIdentityObject) => ({
  identifier: signedIdentity.identity.identifier,
  sign: (object: { readonly link: Link<unknown> }) => signatures.sign(object, by, signedIdentity),
  signedIdentity,
});
export type FixedActor = Pick<ReturnType<typeof actorSigningBy>, "identifier" | "sign">;
export const actorOf = async (by: Signer) => actorSigningBy(by, await publish(by, { at: 0 }));

export async function unverifiedSignatureOver(object: Link<unknown>, by: Signer) {
  const { signedIdentity, signature } = await (await actorOf(by)).sign({
    link: linkOf(new TextEncoder().encode("what the bytes sign")),
  });
  const retargetedSignature = encodeObject(signatures.schema, {
    signedIdentity: new LinkValue(signedIdentity.link),
    object: new LinkValue(object as Link<never>),
    signature,
  });
  return { link: retargetedSignature.link, blobs: [retargetedSignature.bytes, ...signedIdentity.blobs] };
}
export const terms: MailboxTerms = { retentionMilliseconds: 60_000, quotaBytes: 4096, messageLimitBytes: 1024 };

export const serviceSigner = signer(ed25519, 9);
export const serviceRoot = keys.encode(serviceSigner.key);
export const serviceIdentity = (start: number) => identities.encode(serviceSigner.key, { at: start });
export const serviceActor = async (start: number) =>
  actorSigningBy(serviceSigner, await signedIdentities.sign(serviceSigner, serviceIdentity(start)));

export async function setUpService({
  start = 1_000,
  by = serviceSigner,
  store,
}: {
  readonly start?: number;
  readonly by?: Signer;
  readonly store: Store;
}) {
  return new Tasks(store, () => start).run(new SetUpNotaryTask(keyringOf(by), keys.encode(by.key).link));
}

async function recordsIdentityVersion(store: Store): Promise<boolean> {
  for (const link of await writtenObjectsIn(store))
    if ((await readObjectNaming(store, link, signedIdentities.schema)) !== undefined) return true;
  return false;
}

export async function memoryService({
  start = 1_000,
  by = serviceSigner,
  origin = "https://mail.example",
  store = memoryStore(),
  offeredTerms = terms,
  clock,
  accounts = new MemoryAccounts(),
  mailboxes = new MemoryMailboxes(),
}: {
  readonly start?: number;
  readonly by?: Signer;
  readonly origin?: string;
  readonly store?: Store;
  readonly offeredTerms?: MailboxTerms;
  readonly clock?: { now: number };
  readonly accounts?: Accounts;
  readonly mailboxes?: Mailboxes;
} = {}) {
  if (!(await recordsIdentityVersion(store))) await setUpService({ start, by, store });
  let now = start;
  const service = await loadMailboxService(keyringOf(by), {
    origin,
    tasks: new Tasks(store, clock === undefined ? () => now++ : () => clock.now),
    accounts,
    mailboxes,
    terms: offeredTerms,
  });
  return { service, store, accounts, mailboxes };
}

export async function startServer(
  handle: (request: Request, origin: string) => Promise<Response>,
  connect: Handler["connect"] = async () => new Response(null, { status: 404 }),
) {
  const server = await serve({ fetch: (request) => handle(request, server.origin), connect }, 0);
  onTestFinished(() => server.close());
  return server;
}

export async function startService(
  options: Parameters<typeof memoryService>[0] = {},
  answer?: (service: MailboxService, request: Request) => Promise<Response>,
) {
  let run: Awaited<ReturnType<typeof memoryService>> | undefined;
  const server = await startServer(
    async (request) => {
      assert.exists(run);
      return answer !== undefined && request.method === "POST"
        ? answer(run.service, request)
        : run.service.fetch(request);
    },
    async (request) => {
      assert.exists(run);
      return run.service.connect(request);
    },
  );
  run = await memoryService({ ...options, origin: server.origin });
  return { ...run, origin: server.origin, close: () => server.close() };
}

export type CloseFrame = { readonly code: number; readonly reason: string };

/** why: the other end of a socket held in memory, so a test reads what a service sends with no server. */
export function socketTakenBy(take: (socket: Socket) => Promise<void>) {
  const sent: (Uint8Array | CloseFrame)[] = [];
  let notify = () => {};
  let receiver: { onMessage(message: Uint8Array): void; onClose(): void } | undefined;
  const done = take({
    send(message) {
      sent.push(message);
      notify();
    },
    receive: (onMessage, onClose) => {
      receiver = { onMessage, onClose };
    },
    close(code, reason) {
      sent.push({ code, reason });
      notify();
      receiver?.onClose();
    },
  });
  return {
    sent,
    done,
    send: (message: Uint8Array) => receiver?.onMessage(message),
    close: () => receiver?.onClose(),
    async next(): Promise<Uint8Array | CloseFrame> {
      while (sent.length === 0) await new Promise<void>((resolve) => (notify = resolve));
      return sent.shift() as Uint8Array | CloseFrame;
    },
  };
}

export async function signedAtOrigins(service: ServiceData, origins: readonly string[]) {
  const actor = await serviceActor(1_000);
  const signedServices = await Promise.all(
    origins.map(async (origin) => {
      const object = encodeObject(serviceSchema, { ...service, origin });
      return { object, signature: await actor.sign(object) };
    }),
  );
  return signedServices.sort((a, b) => (a.signature.link < b.signature.link ? 1 : -1));
}
