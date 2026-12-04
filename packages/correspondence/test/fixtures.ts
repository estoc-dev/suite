import { ed25519, identityKit, type SecretKeyObject } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  FunctionTable,
  ReceiveBundleTask,
  recordedStatements,
  SqliteBackend,
  Store,
  Tasks,
  type UniformCollection,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { cardSchema, contacts, type RecordedContactData } from "../src/index.ts";

export const { publish, signatures } = identityKit;

export const secretKey = (fill: number) => identityKit.secretKeys.encode(ed25519, new Uint8Array(32).fill(fill));

export const newStore = (): Store =>
  new Store(new SqliteBackend(nodeDatabases()), new FunctionTable([...arrivalFunctions, ...peopleFunctions]));

export const tasksOver = (store: Store, at = 1_000): Tasks => new Tasks(store, () => at);

const transportSchema = schema("Test Transport", { name: string() });

export function mailboxNamed(name: string) {
  const transport = encodeObject(transportSchema, { name });
  const mailbox = encodeObject(mailboxSchema, {
    key: new Uint8Array(32).fill(7),
    transport: new LinkValue(transport.link),
  });
  return { link: mailbox.link, blobs: [...blobsOf(mailbox), ...blobsOf(transport)] };
}

export const cardOf = (name: string, mailbox: ReturnType<typeof mailboxNamed>) => {
  const card = encodeObject(cardSchema, { name, mailbox: new LinkValue(mailbox.link) });
  return { link: card.link, blobs: [...blobsOf(card), ...mailbox.blobs] };
};

export interface Held {
  readonly link: Link<unknown>;
  readonly blobs: readonly Uint8Array[];
}

export function heldWith<L extends Link<unknown>>(
  { link, blobs }: Held & { readonly link: L },
  ...others: readonly Held[]
): Held & { readonly link: L } {
  return { link, blobs: [...blobs, ...others.flatMap((other) => other.blobs)] };
}

export async function storeHolding(...held: readonly Held[]): Promise<Store> {
  const store = newStore();
  await store.commit({ roots: held.map(({ link }) => link), blobs: held.flatMap(({ blobs }) => blobs) });
  return store;
}

export const recordSecretKey = (store: Store, { link, blobs }: SecretKeyObject) =>
  store.commit({ statements: [link], blobs });

export const receive = ({ link, blobs }: Held, store: Store, at?: number) =>
  tasksOver(store, at).run(new ReceiveBundleTask({ link: link as Link<never>, blobs: () => blobs }));

export const recordedIn = async (store: Store): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(await store.snapshot()).members();

export const blobCountOf = async (store: Store): Promise<number> => (await store.snapshot()).blobCount;

export async function contactsIn(store: Store, rows: UniformCollection<RecordedContactData> = contacts) {
  const listed: { readonly identifier: Link<unknown>; readonly name: string; readonly mailbox: Link<unknown> }[] = [];
  for await (const { data } of rows.boundTo(await store.snapshot()).orderedBy("identifier", "name", "mailbox"))
    listed.push({ identifier: data.identifier.link, name: data.name, mailbox: data.mailbox.link });
  return listed;
}
