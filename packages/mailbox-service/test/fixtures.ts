import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CollectionQueryable,
  FunctionTable,
  recordedStatements,
  type Source,
  type UniformCollection,
} from "@estoc/collection";
import {
  type CurveScheme,
  ed25519,
  identityKit,
  type SecretKeyObject,
  type SignedIdentityObject,
  type Signer,
  SoftwareSigner,
} from "@estoc/identity";
import { encodeObject, type Link, LinkValue, linkOf, readObjectNaming, type ValueMap } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { arrivalFunctions, type Reading, type Task, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, onTestFinished } from "vitest";
import { type Accounts, MemoryAccounts } from "../src/accounts.ts";
import { type MailboxTerms, mailboxServiceFunctions, type ServiceData, serviceSchema } from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { serve } from "../src/node.ts";
import { loadMailboxService, type MailboxService } from "../src/server.ts";
import { WriteIdentityVersionTask } from "../src/write-identity-version-task.ts";

export const signer = (scheme: CurveScheme, fill: number) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));

export const memoryQueryable = (backend = new BlobsBackend(nodeDatabase())): CollectionQueryable =>
  new CollectionQueryable(
    new Store(backend),
    new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]),
  );

export function bytesOf({ link, blobs }: { readonly link: Link<unknown>; readonly blobs: readonly Uint8Array[] }) {
  const bytes = blobs.find((each) => linkOf(each) === link);
  if (bytes === undefined) throw new Error(`the blobs of ${link} do not hold it`);
  return bytes;
}

export async function writtenObjectsIn(queryable: CollectionQueryable): Promise<Link<never>[]> {
  const links: Link<never>[] = [];
  for (const statement of await queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements)) {
    const writtenObject = await readObjectNaming(queryable.store, statement, writtenObjectSchema);
    if (writtenObject !== undefined) links.push(writtenObject.data.object.link as Link<never>);
  }
  return links;
}

export const dataOf = async <F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<F[]> =>
  (await source.rowsOf(rows)).map(({ data }) => data);

export async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "mailbox-service-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "service.db");
}

export const { keys, identities, signedIdentities, signatures, publish } = identityKit;

export const secretKey = (scheme: CurveScheme, fill: number) =>
  identityKit.secretKeys.encode(scheme, new Uint8Array(32).fill(fill));

export const tasksAt = (queryable: CollectionQueryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: CollectionQueryable, at = 0): Promise<Reading> =>
  new Tasks(queryable, () => at).reading();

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

export const serviceSecretKey = secretKey(ed25519, 9);
export const serviceSigner = serviceSecretKey.signer;
export const serviceRoot = keys.encode(serviceSigner.key);
export const serviceIdentity = (start: number) => identities.encode(serviceSigner.key, { at: start });
export const serviceActor = async (start: number) =>
  actorSigningBy(serviceSigner, await signedIdentities.sign(serviceSigner, serviceIdentity(start)));

export async function setUpService({
  start = 1_000,
  by = serviceSecretKey,
  queryable,
}: {
  readonly start?: number;
  readonly by?: SecretKeyObject;
  readonly queryable: CollectionQueryable;
}) {
  await recordSecretKey(queryable.store, by);
  const signedIdentity = await publish(by.signer, { at: start });
  await recordIdentityVersion(queryable, signedIdentity, start);
  return signedIdentity;
}

export const recordSecretKey = (store: Store, { link, blobs }: SecretKeyObject = serviceSecretKey) =>
  store.commit({ statements: [link], blobs });

export const recordIdentityVersion = (
  queryable: CollectionQueryable,
  signedIdentity: SignedIdentityObject,
  at: number,
) => tasksAt(queryable, at).run(new WriteIdentityVersionTask(signedIdentity));

async function recordsIdentityVersion(queryable: CollectionQueryable): Promise<boolean> {
  for (const link of await writtenObjectsIn(queryable))
    if ((await readObjectNaming(queryable.store, link, signedIdentities.schema)) !== undefined) return true;
  return false;
}

type TaskConstructor = abstract new (...parameters: never[]) => Task<unknown>;

/**
 * why: a task held with its reading has read nothing by it yet, so what its store takes in while it
 * is held shows whether it reads by that reading. A task that also reads what no snapshot holds is
 * held with its outcome, so tasks held at once have each read what none of the others writes.
 */
export function taskHolder(taskType: TaskConstructor, heldWith: "reading" | "outcome") {
  const pending: (() => void)[] = [];
  const hold = async (task: Task<unknown>) => {
    if (holder.isHolding && task instanceof taskType) await new Promise<void>((release) => pending.push(release));
  };
  const holder = {
    isHolding: false,
    pending,
    release: () => pending.shift()?.(),
    tasksOver: (tasks: Tasks): Tasks => ({
      reading: () => tasks.reading(),
      run: <O>(task: Task<O>) =>
        tasks.run<O>({
          outcomeAt: async (reading) => {
            if (heldWith === "reading") await hold(task);
            const outcome = await task.outcomeAt(reading);
            if (heldWith === "outcome") await hold(task);
            return outcome;
          },
        }),
    }),
  };
  return holder;
}

export async function memoryService({
  start = 1_000,
  by = serviceSecretKey,
  origin = "https://mail.example",
  queryable = memoryQueryable(),
  offeredTerms = terms,
  clock,
  accounts = new MemoryAccounts(),
  mailboxes = new MemoryMailboxes(),
  holder,
}: {
  readonly start?: number;
  readonly by?: SecretKeyObject;
  readonly origin?: string;
  readonly queryable?: CollectionQueryable;
  readonly offeredTerms?: MailboxTerms;
  readonly clock?: { now: number };
  readonly accounts?: Accounts;
  readonly mailboxes?: Mailboxes;
  readonly holder?: Pick<ReturnType<typeof taskHolder>, "tasksOver">;
} = {}) {
  if (!(await recordsIdentityVersion(queryable))) await setUpService({ start, by, queryable });
  let now = start;
  const tasks = new Tasks(queryable, clock === undefined ? () => now++ : () => clock.now);
  const service = await loadMailboxService({
    origin,
    tasks: holder === undefined ? tasks : holder.tasksOver(tasks),
    accounts,
    mailboxes,
    terms: offeredTerms,
  });
  return { service, queryable, accounts, mailboxes };
}

export async function startServer(
  handle: (request: Request, origin: string) => Promise<Response>,
  channelServiceAt: MailboxService["channelServiceAt"] = async () => undefined,
) {
  const server = await serve({ fetch: (request) => handle(request, server.origin), channelServiceAt }, 0);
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
    async (pathname) => {
      assert.exists(run);
      return run.service.channelServiceAt(pathname);
    },
  );
  run = await memoryService({ ...options, origin: server.origin });
  return { ...run, origin: server.origin, close: () => server.close() };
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
