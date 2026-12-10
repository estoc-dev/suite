import {
  ascending,
  CollectionQueryable,
  FunctionTable,
  recordedStatements,
  type UniformCollection,
} from "@estoc/collection";
import { ed25519, identityKit, type SecretKeyObject, type SignatureData } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { ReceiveBundleTask, Tasks } from "@estoc/task";
import {
  cardSchema,
  contactSchema,
  contacts,
  type GivenCardData,
  givenCards,
  messages,
  type RecordedContactData,
  type SignedMessageData,
  type WrittenCardData,
  writtenCards,
} from "../src/index.ts";

export const { publish, signatures } = identityKit;

export const secretKey = (fill: number) => identityKit.secretKeys.encode(ed25519, new Uint8Array(32).fill(fill));

export const newQueryable = (): CollectionQueryable =>
  new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(peopleFunctions));

export const tasksOver = (queryable: CollectionQueryable, at = 1_000): Tasks => new Tasks(queryable, () => at);

const transportSchema = schema("Test Transport", { name: string() });

export function mailboxNamed(name: string) {
  const transport = encodeObject(transportSchema, { name });
  const mailbox = encodeObject(mailboxSchema, {
    key: new Uint8Array(32).fill(7),
    transport: new LinkValue(transport.link),
  });
  return { link: mailbox.link, blobs: [...blobsOf(mailbox), ...blobsOf(transport)] };
}

export const cardOf = (name: string, mailbox: ReturnType<typeof mailboxNamed>, at = 0) => {
  const card = encodeObject(cardSchema, { name, mailbox: new LinkValue(mailbox.link), at });
  return { link: card.link, blobs: [...blobsOf(card), ...mailbox.blobs] };
};

export interface HeldObject {
  readonly link: Link<unknown>;
  readonly blobs: readonly Uint8Array[];
}

export type HeldSignature = HeldObject & { readonly link: Link<EncodedObject<SignatureData>> };

export function heldWith<L extends Link<unknown>>(
  { link, blobs }: HeldObject & { readonly link: L },
  ...others: readonly HeldObject[]
): HeldObject & { readonly link: L } {
  return { link, blobs: [...blobs, ...others.flatMap((other) => other.blobs)] };
}

export function contactOf(card: HeldSignature): HeldObject {
  const contact = encodeObject(contactSchema, { card: new LinkValue(card.link) });
  return heldWith({ link: contact.link, blobs: blobsOf(contact) }, card);
}

export async function queryableHolding(...held: readonly HeldObject[]): Promise<CollectionQueryable> {
  const queryable = newQueryable();
  await queryable.store.commit({ roots: held.map(({ link }) => link), blobs: held.flatMap(({ blobs }) => blobs) });
  return queryable;
}

export const recordSecretKey = (store: Store, { link, blobs }: SecretKeyObject) =>
  store.commit({ statements: [link], blobs });

export const receive = ({ link, blobs }: HeldObject, queryable: CollectionQueryable, at?: number) =>
  tasksOver(queryable, at).run(new ReceiveBundleTask({ link: link as Link<never>, blobs: () => blobs }));

export const recordedIn = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements);

export const blobCountOf = async (queryable: CollectionQueryable): Promise<number> =>
  (await queryable.store.snapshot()).blobCount;

export interface ListedContact {
  readonly identifier: Link<unknown>;
  readonly card: Link<unknown>;
  readonly name: string;
  readonly mailbox: Link<unknown>;
  readonly at: number;
}

export async function contactsIn(
  queryable: CollectionQueryable,
  rows: UniformCollection<RecordedContactData> = contacts,
) {
  const listed: ListedContact[] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(rows.orderedBy(ascending("identifier"), ascending("name"), ascending("mailbox"), ascending("card"))))
    listed.push({
      identifier: data.identifier.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
    });
  return listed;
}

export interface ListedWrittenCard extends ListedContact {
  readonly signedIdentity: Link<unknown>;
}

export async function writtenCardsIn(
  queryable: CollectionQueryable,
  rows: UniformCollection<WrittenCardData> = writtenCards,
) {
  const listed: ListedWrittenCard[] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(rows.orderedBy(ascending("identifier"), ascending("name"), ascending("mailbox"), ascending("card"))))
    listed.push({
      signedIdentity: data.signedIdentity.link,
      identifier: data.identifier.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
    });
  return listed;
}

export interface ListedMessage {
  readonly from: Link<unknown>;
  readonly message: Link<unknown>;
  readonly to: Link<unknown>;
  readonly body: Link<unknown>;
  readonly at: number;
}

export async function messagesIn(
  queryable: CollectionQueryable,
  rows: UniformCollection<SignedMessageData> = messages,
): Promise<ListedMessage[]> {
  const listed: ListedMessage[] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(rows.orderedBy(ascending("at"), ascending("message"))))
    listed.push({
      from: data.from.link,
      message: data.message.link,
      to: data.to.link,
      body: data.body.link,
      at: data.at,
    });
  return listed;
}

export async function messagesWithOutboundIn(
  queryable: CollectionQueryable,
): Promise<[message: Link<unknown>, outboundBundle: Link<unknown> | undefined][]> {
  const listed: [message: Link<unknown>, outboundBundle: Link<unknown> | undefined][] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(messages.orderedBy(ascending("at"), ascending("message"))))
    listed.push([data.message.link, data.outboundBundle?.link]);
  return listed;
}

export interface ListedGivenCard {
  readonly from: Link<unknown>;
  readonly to: Link<unknown>;
  readonly message: Link<unknown>;
  readonly card: Link<unknown>;
  readonly name: string;
  readonly mailbox: Link<unknown>;
  readonly at: number;
  readonly outboundBundle: Link<unknown> | undefined;
}

export async function givenCardsIn(
  queryable: CollectionQueryable,
  rows: UniformCollection<GivenCardData> = givenCards,
): Promise<ListedGivenCard[]> {
  const listed: ListedGivenCard[] = [];
  for (const { data } of await queryable
    .sourceAt(await queryable.store.snapshot())
    .rowsInOrderOf(rows.orderedBy(ascending("at"), ascending("message"))))
    listed.push({
      from: data.from.link,
      to: data.to.link,
      message: data.message.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
      outboundBundle: data.outboundBundle?.link,
    });
  return listed;
}
