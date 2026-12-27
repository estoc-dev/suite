import { ed25519, identityKit, type SecretKey, type Signature, type signatureSchema } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { type DataObject, encodeObject, type Link, Reference, TaggedObject } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { ascending, FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, type Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { Tasks } from "@estoc/task";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { receiveObject } from "../../task/test/tasks.ts";
import { cardSchema, contactSchema, contacts, givenCards, messages, writtenCards } from "../src/index.ts";

export { publish } from "../../identity/test/fixtures.ts";
export const { signatures } = identityKit;

export const secretKey = (fill: number) => identityKit.secretKeys.encode(ed25519, new Uint8Array(32).fill(fill));

export const newQueryable = (): Queryable =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

export const tasksOver = (queryable: Queryable, at = 1_000): Tasks => new Tasks(queryable, () => at);

const transportSchema = schema("Test Transport", { name: string() });

export function mailboxNamed(name: string) {
  const transport = encodeObject(transportSchema, { name });
  return encodeObject(mailboxSchema, { key: new Uint8Array(32).fill(7), transport: Reference.fromBlob(transport) });
}

export const cardOf = (name: string, mailbox: DataObject<typeof mailboxSchema>, at = 0) =>
  encodeObject(cardSchema, { name, mailbox: Reference.fromBlob(mailbox), at });

export type HeldObject = TaggedObject | { readonly object: TaggedObject };

const objectOf = (held: HeldObject): TaggedObject => (held instanceof TaggedObject ? held : held.object);

export const contactOf = (card: Signature) => encodeObject(contactSchema, { card: Reference.fromBlob(card.object) });

export async function queryableHolding(...held: readonly HeldObject[]): Promise<Queryable> {
  const queryable = newQueryable();
  await wrappedStoreOf(queryable.store).commit({ roots: held.map(objectOf) });
  return queryable;
}

export const recordSecretKey = (store: Store, { object }: SecretKey) => store.commit({ roots: [object] });

export async function receive(held: HeldObject, queryable: Queryable, at?: number) {
  return receiveObject(tasksOver(queryable, at), objectOf(held));
}

export const revisionOf = async (queryable: Queryable): Promise<number> => (await queryable.store.snapshot()).revision;

export interface ListedContact {
  readonly identifier: Link<unknown>;
  readonly card: Link<unknown>;
  readonly name: string;
  readonly mailbox: Link<unknown>;
  readonly at: number;
}

export async function contactsIn(queryable: Queryable, rows: typeof contacts = contacts) {
  const listed: ListedContact[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.orderedBy(ascending("identifier"), ascending("name"), ascending("mailbox"), ascending("card")),
  ))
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

export async function writtenCardsIn(queryable: Queryable, rows: typeof writtenCards = writtenCards) {
  const listed: ListedWrittenCard[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.orderedBy(ascending("identifier"), ascending("name"), ascending("mailbox"), ascending("card")),
  ))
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
  readonly message: Link<DataObject<typeof signatureSchema>>;
  readonly to: Link<unknown>;
  readonly body: Link<unknown>;
  readonly at: number;
}

export async function messagesIn(queryable: Queryable, rows: typeof messages = messages): Promise<ListedMessage[]> {
  const listed: ListedMessage[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.orderedBy(ascending("at"), ascending("message")),
  ))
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
  queryable: Queryable,
): Promise<[message: Link<unknown>, outboundBundle: Link<unknown> | undefined][]> {
  const listed: [message: Link<unknown>, outboundBundle: Link<unknown> | undefined][] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    messages.orderedBy(ascending("at"), ascending("message")),
  ))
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
  queryable: Queryable,
  rows: typeof givenCards = givenCards,
): Promise<ListedGivenCard[]> {
  const listed: ListedGivenCard[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.orderedBy(ascending("at"), ascending("message")),
  ))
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
