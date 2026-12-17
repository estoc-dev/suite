import { type Bundle, encodeBundle } from "@estoc/bundle";
import { ed25519 } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { httpTransport } from "@estoc/mailbox/http";
import { type DataObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { inboundSchema, ReceiveBundleTask, Tasks } from "@estoc/task";
import { assert } from "vitest";
import { recordedStatementsIn } from "../../../query/test/links-read.ts";
import { type MailboxOffer, mailboxOfferSchema, originSchema, Services, serviceSchema } from "../../src/index.ts";
import {
  actorSigningBy,
  type FixedActor,
  memoryQueryable,
  publish,
  serviceRoot,
  serviceSigner,
  signer,
  tasksAt,
  terms,
} from "../fixtures.ts";

export const mallory = signer(ed25519, 6);

export const offer = encodeObject(mailboxOfferSchema, { identity: new LinkValue(serviceRoot.link), ...terms });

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

export function client() {
  const queryable = memoryQueryable();
  return { queryable, services: new Services(new Tasks(queryable, Date.now)) };
}

export async function mailboxOfferAt(services: Services, origin: string): Promise<MailboxOffer> {
  const {
    mailboxOffers: [mailboxOffer],
  } = await services.fetch(origin);
  assert.exists(mailboxOffer);
  return mailboxOffer;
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

export async function receiveAtMailbox(queryable: Queryable, bundle: Bundle) {
  const transport = encodeObject(httpTransport.schema, { url: "https://elsewhere.example/" });
  const mailbox = encodeObject(mailboxSchema, {
    key: new Uint8Array(32).fill(7),
    transport: new LinkValue(transport.link),
  });
  await queryable.store.commit({
    roots: [mailbox.link],
    blobs: [mailbox, ...mailboxSchema.blobs, transport, ...httpTransport.schema.blobs],
  });
  await tasksAt(queryable).run(new ReceiveBundleTask(bundle, mailbox));
}

export async function removeAgent(queryable: Queryable) {
  const agent = signer(ed25519, 7);
  const earlier = await publish(serviceSigner, { agents: [agent.key], at: 1_500 });
  const later = await publish(serviceSigner, { prior: earlier, at: 2_000 });
  await queryable.store.commit({ roots: [later.link], blobs: later.blobs });
  return actorSigningBy(agent, earlier);
}
