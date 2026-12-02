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
  recordedStatements,
  SqliteBackend,
  Store,
  type Task,
  Tasks,
  writtenObjectSchema,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, onTestFinished } from "vitest";
import { type Accounts, MemoryAccounts } from "../src/accounts.ts";
import { type MailboxTerms, mailboxServiceFunctions, type ServiceData, serviceSchema } from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { serve } from "../src/node.ts";
import { setUpNotary } from "../src/notary.ts";
import { loadMailboxService, type MailboxService } from "../src/server.ts";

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

// A kit of its own, as a process apart from the service has: the service has verified nothing that
// the tests sign before it reads it.
const kit = loadIdentity(schemes);
export const { keys, identities, signedIdentities, signatures, publish } = kit;

export const keyringOf = (by: Signer): Pick<Keyring, "signerFor"> => ({
  signerFor: async (key) => (key === keys.encode(by.key).link ? by : undefined),
});

/** A task of `store` whose time is `at`, kept after its run: it reads what the store held when it was run. */
export const taskOf = (store: Store, at = 0): Promise<Task> => new Tasks(store, () => at).run(async (task) => task);

/** It signs by `signedIdentity` in whichever task, and where there is none, as whoever posts to a service does. */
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
export const terms: MailboxTerms = { retention: 60_000, quota: 4096, size: 1024 };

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
  return setUpNotary(keyringOf(by), keys.encode(by.key).link, new Tasks(store, () => start));
}

async function recordsIdentityVersion(store: Store): Promise<boolean> {
  for (const link of await writtenObjectsIn(store))
    if ((await readObjectNaming(store, link, signedIdentities.schema)) !== undefined) return true;
  return false;
}

/**
 * A service that keeps everything in memory, and whose clock counts up a
 * millisecond a reading from `start`, or stands at `clock.now` when it is
 * given, which a test moves. Given the store of another, with its accounts
 * and its mailboxes, it is that service started again. It is set up as
 * `setUpService` does unless its store records an identity version.
 */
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

export async function startServer(handle: (request: Request, origin: string) => Promise<Response>) {
  const server = await serve((request) => handle(request, server.origin), 0);
  onTestFinished(() => server.close());
  return server;
}

export async function startService(
  options: Parameters<typeof memoryService>[0] = {},
  answer?: (service: MailboxService, request: Request) => Promise<Response>,
) {
  let run: Awaited<ReturnType<typeof memoryService>> | undefined;
  const server = await startServer(async (request) => {
    assert.exists(run);
    return answer !== undefined && request.method === "POST"
      ? answer(run.service, request)
      : run.service.fetch(request);
  });
  run = await memoryService({ ...options, origin: server.origin });
  return { ...run, origin: server.origin, close: () => server.close() };
}

/**
 * The signatures over a Service like `service` at each of `origins`, each
 * with its Service, the greater link first, of a service that first started
 * at 1000, as `memoryService` starts one unless it is given another start.
 */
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
