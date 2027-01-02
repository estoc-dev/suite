import { ed25519, type Identity, identityKit, type SecretKey, type signatureSchema } from "@estoc/identity";
import { keyringServices } from "@estoc/keyring";
import { mailboxSchema } from "@estoc/mailbox";
import { type DataObject, encodeObject, type Link, TaggedObject } from "@estoc/object";
import { peopleServices } from "@estoc/people";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, type Service } from "@estoc/task";
import { readRows } from "../../query/test/read-rows.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { cardSchema, contacts, givenCards, messageDeliveries, messages, writtenCards } from "../src/index.ts";

export const { signatures } = identityKit;

export interface OwnIdentity {
  readonly identity: Identity;
  readonly secretKey: SecretKey;
}

export function ownIdentity(fill: number): OwnIdentity {
  const secretKey = identityKit.secretKeys.encode(ed25519, new Uint8Array(32).fill(fill));
  return { identity: identityKit.identities.encode(secretKey.key), secretKey };
}

export const newQueryable = (): Queryable =>
  new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

export const services: readonly Service[] = [...peopleServices, ...keyringServices];

export const hostOver = (queryable: Queryable, at = 1_000): ActionHost => new ActionHost(queryable, () => at, services);

const transportSchema = schema("Test Transport", { name: string() });

export function mailboxNamed(name: string) {
  const transport = encodeObject(transportSchema, { name });
  return encodeObject(mailboxSchema, { key: new Uint8Array(32).fill(7), transport });
}

export const cardOf = (name: string, mailbox: DataObject<typeof mailboxSchema>, at = 0) =>
  encodeObject(cardSchema, { name, mailbox, at });

export type HeldObject = TaggedObject | { readonly object: TaggedObject };

const objectOf = (heldObject: HeldObject): TaggedObject =>
  heldObject instanceof TaggedObject ? heldObject : heldObject.object;

export async function queryableHolding(...heldObjects: readonly HeldObject[]): Promise<Queryable> {
  const queryable = newQueryable();
  await queryable.store.commit(heldObjects.map(objectOf));
  await hostOver(queryable).answerHeldRequests();
  return queryable;
}

export const recordSecretKey = (store: Store, { secretKey }: OwnIdentity) => store.commit([secretKey.object]);

export async function receive(heldObject: HeldObject, queryable: Queryable, at?: number) {
  return receiveObject(hostOver(queryable, at), objectOf(heldObject));
}

export const readHeadName = async ({ store }: Queryable): Promise<Link<unknown>> => (await store.readHead()).readName();

export interface ListedContact {
  readonly identity: Link<unknown>;
  readonly card: Link<unknown>;
  readonly name: string;
  readonly mailbox: Link<unknown>;
  readonly at: number;
}

export async function contactsIn(queryable: Queryable, rows: typeof contacts = contacts) {
  const listedContacts: ListedContact[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    rows.orderedBy(ascending("identity"), ascending("name"), ascending("mailbox"), ascending("card")),
  ))
    listedContacts.push({
      identity: data.identity.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
    });
  return listedContacts;
}

export async function writtenCardsIn(queryable: Queryable, rows: typeof writtenCards = writtenCards) {
  const listedCards: ListedContact[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    rows.orderedBy(ascending("identity"), ascending("name"), ascending("mailbox"), ascending("card")),
  ))
    listedCards.push({
      identity: data.identity.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
    });
  return listedCards;
}

export interface ListedMessage {
  readonly from: Link<unknown>;
  readonly message: Link<DataObject<typeof signatureSchema>>;
  readonly to: Link<unknown>;
  readonly body: Link<unknown>;
  readonly at: number;
}

export async function messagesIn(queryable: Queryable, rows: typeof messages = messages): Promise<ListedMessage[]> {
  const listedMessages: ListedMessage[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    rows.orderedBy(ascending("at"), ascending("message")),
  ))
    listedMessages.push({
      from: data.from.link,
      message: data.message.link,
      to: data.to.link,
      body: data.body.link,
      at: data.at,
    });
  return listedMessages;
}

export interface ListedDelivery {
  readonly message: Link<unknown>;
  readonly mailbox: Link<unknown>;
  readonly isAwaited: boolean;
  readonly isAccepted: boolean | undefined;
  readonly problem: string | undefined;
}

export async function deliveriesIn(queryable: Queryable): Promise<ListedDelivery[]> {
  const rows = await readRows(new QueryableSnapshot(queryable, await queryable.store.readHead()), messageDeliveries);
  return rows.map(({ data }) => ({
    message: data.message.link,
    mailbox: data.mailbox.link,
    isAwaited: data.awaitedBundle !== undefined,
    isAccepted: data.isAccepted,
    problem: data.problem,
  }));
}

export interface ListedGivenCard {
  readonly from: Link<unknown>;
  readonly to: Link<unknown>;
  readonly message: Link<unknown>;
  readonly card: Link<unknown>;
  readonly name: string;
  readonly mailbox: Link<unknown>;
  readonly at: number;
}

export async function givenCardsIn(
  queryable: Queryable,
  rows: typeof givenCards = givenCards,
): Promise<ListedGivenCard[]> {
  const listedCards: ListedGivenCard[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    rows.orderedBy(ascending("at"), ascending("message")),
  ))
    listedCards.push({
      from: data.from.link,
      to: data.to.link,
      message: data.message.link,
      card: data.card.link,
      name: data.name,
      mailbox: data.mailbox.link,
      at: data.at,
    });
  return listedCards;
}
