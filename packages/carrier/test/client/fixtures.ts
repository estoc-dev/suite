import { type Bundle, encodeBundle } from "@estoc/bundle";
import { ed25519, eip191, identityKit, type SignedIdentityObject, type Signer, solanaOffchain } from "@estoc/identity";
import { GenerateKeyTask, signerFor } from "@estoc/keyring";
import { MailboxKey, mailboxSchema } from "@estoc/mailbox";
import { httpTransport as http } from "@estoc/mailbox/http";
import { type DataObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { inboundSchema, ReceiveBundleTask, Tasks } from "@estoc/task";
import { assert } from "vitest";
import { recordedStatementsIn } from "../../../query/test/links-read.ts";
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
  startCarrier,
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

export async function inboundRowsOf(queryable: Queryable) {
  const rows: (readonly [Link<unknown>, string])[] = [];
  for (const statement of await recordedStatementsIn(queryable)) {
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
): Promise<{ readonly queryable: Queryable; readonly signedIdentity: SignedIdentityObject }> {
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

export async function signedService(origin: string, offers: readonly DataObject[], by: FixedActor, at = 1) {
  const listedOffers = offers.map(({ link }) => new LinkValue(link));
  const service = encodeObject(serviceSchema, { origin, at, offers: listedOffers });
  const signature = await by.sign(service);
  const blobs = [
    service,
    ...serviceSchema.blobs,
    ...offers.flatMap((object) => [object, ...object.schema.blobs]),
    ...serviceRoot.blobs,
  ];
  return encodeBundle(signature.link, [...signature.blobs, ...blobs]);
}

export async function writeMailbox(queryable: Queryable, url: string) {
  const transport = encodeObject(http.schema, { url });
  const mailbox = encodeObject(mailboxSchema, { key: mailboxKey.publicKey, transport: new LinkValue(transport.link) });
  await queryable.store.commit({
    roots: [mailbox.link],
    blobs: [mailbox, ...mailboxSchema.blobs, transport, ...http.schema.blobs],
  });
  return mailbox;
}

export async function receiveAtMailbox(queryable: Queryable, bundle: Bundle) {
  const mailbox = await writeMailbox(queryable, `https://elsewhere.example/${"1".repeat(32)}`);
  await tasksAt(queryable).run(new ReceiveBundleTask(bundle, mailbox));
}

export async function removeAgent(queryable: Queryable) {
  const agent = signer(ed25519, 7);
  const earlier = await publish(serviceSigner, { agents: [agent.key], at: 1_500 });
  const later = await publish(serviceSigner, { prior: earlier, at: 2_000 });
  await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
  return actorSigningBy(agent, earlier);
}

export const keyOf = (fill: number) => new Uint8Array(32).fill(fill);
export const mailboxKey = await MailboxKey.fromSecretKey(keyOf(7));

export function firstOffersOf({ accountOffers: [accountOffer], mailboxOffers: [mailboxOffer] }: Service) {
  assert.exists(accountOffer);
  assert.exists(mailboxOffer);
  return { accountOffer, mailboxOffer };
}

export async function withAccount(actor: FixedActor, options: Parameters<typeof startCarrier>[0] = {}) {
  const run = await startCarrier(options);
  const { queryable, services } = client();
  const { accountOffer, mailboxOffer } = firstOffersOf(await services.fetch(run.origin));
  await accountOffer.accept(actor);
  return { run, queryable, services, offer: mailboxOffer };
}

export async function openMailbox(
  queryable: Queryable,
  offer: MailboxOffer,
  actor: FixedActor,
  key = mailboxKey.publicKey,
) {
  const transport = await offer.open(actor, key);
  const mailbox = encodeObject(mailboxSchema, { key, transport: new LinkValue(transport.link) });
  await queryable.store.commit({ roots: [mailbox.link], blobs: [mailbox, ...mailboxSchema.blobs] });
  return { transport, mailbox: mailbox.link };
}
