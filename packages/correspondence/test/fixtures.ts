import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { mailboxSchema } from "@estoc/mailbox";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import { FunctionTable, recordedStatements, SqliteBackend, Store, Tasks, type UniformCollection } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { contacts, type RecordedContactData } from "../src/index.ts";

export const { publish, signedIdentities } = identityKit;

export const signer = (fill: number) => SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));

export const newStore = (): Store => new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));

export const tasksOver = (store: Store): Tasks => new Tasks(store, () => 1_000);

const transportSchema = schema("Test Transport", { name: string() });

export function mailboxNamed(name: string) {
  const transport = encodeObject(transportSchema, { name });
  const mailbox = encodeObject(mailboxSchema, {
    key: new Uint8Array(32).fill(7),
    transport: new LinkValue(transport.link),
  });
  return { link: mailbox.link, blobs: [...blobsOf(mailbox), ...blobsOf(transport)] };
}

interface Held {
  readonly link: Link<unknown>;
  readonly blobs: readonly Uint8Array[];
}

export async function storeHolding(...held: readonly Held[]): Promise<Store> {
  const store = newStore();
  await store.commit({ roots: held.map(({ link }) => link), blobs: held.flatMap(({ blobs }) => blobs) });
  return store;
}

export const recordedIn = async (store: Store): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(await store.snapshot()).members();

export const blobCountOf = async (store: Store): Promise<number> => (await store.snapshot()).blobCount;

export async function contactsIn(store: Store, rows: UniformCollection<RecordedContactData> = contacts) {
  const listed: { readonly identifier: Link<unknown>; readonly mailbox: Link<unknown> }[] = [];
  for await (const { data } of rows.boundTo(await store.snapshot()).orderedBy("identifier", "mailbox"))
    listed.push({ identifier: data.identifier.link, mailbox: data.mailbox.link });
  return listed;
}
