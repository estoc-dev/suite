import { Client, Runtime, receiveBundleFile } from "@estoc/app";
import { fetchMailboxOffer, type MailboxTerms, openInbox } from "@estoc/carrier";
import { portChannel } from "@estoc/channel";
import { cardSchema, contactSchema } from "@estoc/correspondence";
import { ed25519, type identitySchema, signatureSchema } from "@estoc/identity";
import { createIdentity, signObjectSchema } from "@estoc/keyring";
import { type BlobAt, DataObject, encodeObject, type TaggedObject } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, expect, onTestFinished } from "vitest";
import { terms } from "../../carrier/test/fixtures.ts";
import { chatApp, contactsList, signedObjectsList, writtenCardsList } from "../src/app.ts";

// why: the terms that a carrier of the fixtures offers take no message as long as a signed text.
export const offeredTerms: MailboxTerms = { ...terms, quotaBytes: 1 << 20, messageLimitBytes: 1 << 16 };

export const queryableOver = (backend = new BlobsBackend(nodeMemoryDatabase())) =>
  new TableQueryable(new Store(backend), nodeMemoryDatabase());

export async function openPage(queryable = queryableOver()): Promise<{ client: Client; close(): Promise<void> }> {
  const { port1, port2 } = new MessageChannel();
  const runtime = await Runtime.open(queryable, chatApp);
  const servingRun = runtime.serve(portChannel(port2));
  const channel = portChannel(port1);
  const controller = new AbortController();
  const triggerRun = runtime.runTriggers(controller.signal);
  const close = async () => {
    channel.close();
    controller.abort();
    await Promise.all([servingRun, triggerRun]);
  };
  onTestFinished(close);
  return { client: new Client(channel), close };
}

export const pageOfChat = async (): Promise<Client> => (await openPage()).client;

export type IdentityBlob = BlobAt<DataObject<typeof identitySchema>>;
export type SignatureBlob = BlobAt<DataObject<typeof signatureSchema>>;

export async function sign(page: Client, identity: IdentityBlob, object: TaggedObject): Promise<SignatureBlob> {
  const request = encodeObject(signObjectSchema, { identity, object });
  await page.writeRoot(request);
  const { rows } = await (await page.snapshot()).pageOf(signedObjectsList, 0);
  const signedObject = rows.find(({ data }) => data.request.link === request.link);
  assert.exists(signedObject);
  return signedObject.readLinkedBlob(signedObject.data.signature.link);
}

export async function makeCardAt(origin: string, page: Client, name: string): Promise<void> {
  const createdIdentity = (await page.perform(createIdentity, { scheme: ed25519.name })).result;
  const fetchedOffer = (await page.perform(fetchMailboxOffer, { origin })).result;
  const offer = await fetchedOffer.readLinkedBlob(fetchedOffer.data.mailboxOffer.link);
  const openedInbox = (await page.perform(openInbox, { offer })).result;
  const mailbox = await openedInbox.readLinkedBlob(openedInbox.data.mailbox.link);
  const identity = await createdIdentity.readLinkedBlob(createdIdentity.data.identity.link);
  await sign(page, identity, encodeObject(cardSchema, { name, mailbox, at: Date.now() }));
}

export async function writtenCardAt(page: Client): Promise<{ identity: IdentityBlob; card: SignatureBlob }> {
  const { rows } = await (await page.snapshot()).pageOf(writtenCardsList, 0);
  const [writtenCard, ...others] = rows;
  assert.exists(writtenCard);
  expect(others).toEqual([]);
  const { identity, card } = writtenCard.data;
  return {
    identity: await writtenCard.readLinkedBlob(identity.link),
    card: await writtenCard.readLinkedBlob(card.link),
  };
}

export async function recordCardInFile(file: Uint8Array, page: Client) {
  const { result } = await page.perform(receiveBundleFile, { file });
  const card = new DataObject(await result.readLinkedObject(result.data.root.link), signatureSchema);
  await page.writeRoot(encodeObject(contactSchema, { card }));
  const { rows } = await (await page.snapshot()).pageOf(contactsList, 0);
  const [contact, ...others] = rows;
  assert.exists(contact);
  expect(others).toEqual([]);
  return contact.data;
}
