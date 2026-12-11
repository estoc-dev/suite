import { type Bundle, encodeBundle } from "@estoc/bundle";
import type { CollectionQueryable } from "@estoc/collection";
import { recordedStatements } from "@estoc/collection";
import { ed25519, eip191, identityKit, type SignedIdentityObject, type Signer, solanaOffchain } from "@estoc/identity";
import { GenerateKeyTask, signerFor } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { httpTransport as http } from "@estoc/mailbox/http";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { inboundSchema, ReceiveBundleTask, Tasks } from "@estoc/task";
import { assert } from "vitest";
import {
  accountOfferSchema,
  type MailboxOffer,
  originSchema,
  type Service,
  Services,
  serviceSchema,
} from "../../src/index.ts";
import {
  actorSigningBy,
  type FixedActor,
  memoryQueryable,
  publish,
  serviceRoot,
  serviceSigner,
  signer,
  startService,
  tasksAt,
} from "../fixtures.ts";

export const alice = signer(ed25519, 1);
export const bob = signer(ed25519, 5);
export const wallet = signer(eip191, 2);
export const laptop = signer(ed25519, 3);
export const phone = signer(solanaOffchain, 4);
export const mallory = signer(ed25519, 6);

export const offer = encodeObject(accountOfferSchema, { identity: new LinkValue(serviceRoot.link) });

export const agentOf = async (agent: Signer, root: Signer) =>
  actorSigningBy(agent, await publish(root, { agents: [agent.key] }));

export async function inboundRowsOf(queryable: CollectionQueryable) {
  const rows: (readonly [Link<never>, string])[] = [];
  for (const statement of await queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements)) {
    const inbound = await readObjectNaming(queryable.store, statement, inboundSchema);
    if (inbound === undefined) continue;
    const { bundle, via } = inbound.data;
    assert.exists(via);
    rows.push([bundle.link, (await readObject(queryable.store, via.link, originSchema)).data.origin]);
  }
  return rows.sort(([a], [b]) => (a < b ? -1 : 1));
}

export async function personWithRootSecretKey(
  queryable = memoryQueryable(),
): Promise<{ readonly queryable: CollectionQueryable; readonly signedIdentity: SignedIdentityObject }> {
  const tasks = new Tasks(queryable, Date.now);
  const key = await tasks.run(new GenerateKeyTask(ed25519));
  const root = await signerFor(key.link, await tasks.reading());
  if (root === undefined) throw new Error(`the store records no Secret Key of ${key.link}, which was just generated`);
  const signedIdentity = await identityKit.publish(root, { at: 0 });
  await queryable.store.commit({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
  return { queryable, signedIdentity };
}

export function client() {
  const queryable = memoryQueryable();
  return { queryable, services: new Services(new Tasks(queryable, Date.now)) };
}

export async function accountAt(services: Services, origin: string) {
  const {
    accountOffers: [accountOffer],
  } = await services.fetch(origin);
  assert.exists(accountOffer);
  return accountOffer;
}

export async function signedService(origin: string, offers: readonly EncodedObject[], by: FixedActor, at = 1) {
  const listedOffers = offers.map(({ link }) => new LinkValue(link));
  const service = encodeObject(serviceSchema, { origin, at, offers: listedOffers });
  const signature = await by.sign(service);
  const blobs = [
    service.bytes,
    ...serviceSchema.blobs,
    ...offers.flatMap((object) => [object.bytes, ...object.schema.blobs]),
    ...serviceRoot.blobs,
  ];
  return encodeBundle(signature.link, [...signature.blobs, ...blobs]);
}

export async function writeMailbox(queryable: CollectionQueryable, url: string) {
  const transport = encodeObject(http.schema, { url });
  const mailbox = encodeObject(mailboxSchema, { key: keyOf(7), transport: new LinkValue(transport.link) });
  await queryable.store.commit({
    roots: [mailbox.link],
    blobs: [mailbox.bytes, ...mailboxSchema.blobs, transport.bytes, ...http.schema.blobs],
  });
  return mailbox;
}

export async function receiveAtMailbox(queryable: CollectionQueryable, bundle: Bundle) {
  const mailbox = await writeMailbox(queryable, `https://elsewhere.example/${"1".repeat(32)}`);
  await tasksAt(queryable).run(new ReceiveBundleTask(bundle, mailbox));
}

export async function removeAgent(queryable: CollectionQueryable) {
  const agent = signer(ed25519, 7);
  const earlier = await publish(serviceSigner, { agents: [agent.key], at: 1_500 });
  const later = await publish(serviceSigner, { prior: earlier, at: 2_000 });
  await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
  return actorSigningBy(agent, earlier);
}

export const keyOf = (fill: number) => new Uint8Array(32).fill(fill);

export function firstOffersOf({ accountOffers: [accountOffer], mailboxOffers: [mailboxOffer] }: Service) {
  assert.exists(accountOffer);
  assert.exists(mailboxOffer);
  return { accountOffer, mailboxOffer };
}

export async function withAccount(actor: FixedActor, options: Parameters<typeof startService>[0] = {}) {
  const run = await startService(options);
  const { queryable, services } = client();
  const { accountOffer, mailboxOffer } = firstOffersOf(await services.fetch(run.origin));
  await accountOffer.accept(actor);
  return { run, queryable, services, offer: mailboxOffer };
}

export async function openMailbox(
  queryable: CollectionQueryable,
  offer: MailboxOffer,
  actor: FixedActor,
  key = keyOf(7),
) {
  const transport = await offer.open(actor, key);
  const mailbox = encodeObject(mailboxSchema, { key, transport: new LinkValue(transport.link) });
  await queryable.store.commit({ roots: [mailbox.link], blobs: [mailbox.bytes, ...mailboxSchema.blobs] });
  return { transport, mailbox: mailbox.link };
}
