import {
  type Blob,
  blobsOf,
  DataObject,
  type DataOf,
  type Link,
  Model,
  type Reader,
  readBlob,
  readObject,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import { equalBytes } from "@noble/curves/utils.js";
import { MailboxPublicKey } from "./key.ts";
import { mailboxSchema } from "./schema.ts";

/**
 * why: a transport carries ciphertexts even where it encrypts on its own: a message is kept, passed
 * on and can arrive late, so the layer from end to end is the same whatever carries it.
 */
export interface Transport<F extends SchemaObject = SchemaObject> {
  readonly schema: F;
  /**
   * must: an implementation throws `UndeliveredMessage` when the transport object names a place that
   * no route reaches.
   */
  routeTo(transport: DataOf<F>): Route;
}

export interface Route {
  /**
   * - must: an implementation rejects with `UndeliveredMessage` when the ciphertext cannot be handed on.
   * - must: a caller takes resolving only as the ciphertext handed on, not as a sign that the message
   *   arrived.
   */
  deliver(ciphertext: Uint8Array<ArrayBuffer>): Promise<void>;
}

/**
 * must: a transport picks the kind by what a sender can do next: `later` when the same can be sent
 * again later, as when the network is down or the mailbox is full; `gone` when the mailbox takes
 * nothing more and another is needed; `refused` when the mailbox takes others but not this one, as
 * when it is too large.
 */
export class UndeliveredMessage extends Error {
  override readonly name = "UndeliveredMessage";
  readonly kind: "later" | "gone" | "refused";

  constructor(kind: UndeliveredMessage["kind"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.kind = kind;
  }
}

export interface Options {
  readonly transports: readonly Transport[];
}

export class Mailbox extends Model<typeof mailboxSchema> {
  readonly #key: MailboxPublicKey;
  readonly #transport: DataObject;
  readonly #route: Route;

  constructor(
    object: DataObject<typeof mailboxSchema>,
    key: MailboxPublicKey,
    transport: DataObject,
    implementation: Transport,
  ) {
    super(object);
    if (!equalBytes(object.data.key, key.bytes)) throw new Error(`${object.link} holds another key than it is given`);
    if (object.data.transport.link !== transport.link)
      throw new Error(`${object.link} does not link to ${transport.link} as its transport`);
    this.#key = key;
    this.#transport = transport;
    this.#route = implementation.routeTo(transport.data);
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object, blobsOf(this.#transport));
  }

  async send(root: Link<unknown>, blobs: Iterable<Blob>): Promise<void> {
    await this.#route.deliver(await this.#key.seal(root, blobs));
  }
}

/**
 * why: a mailbox whose transport is not given is out of reach as much as one that its transport has
 * no route to, so it too is turned back as gone.
 */
export async function mailboxAt(
  link: Link<DataObject<typeof mailboxSchema>>,
  reader: Reader,
  { transports }: Options,
): Promise<Mailbox> {
  const object = await readObject(reader, link, mailboxSchema);
  const decodedTransport = decodeTransport(await readBlob(reader, object.data.transport.link), transports);
  if (decodedTransport.transport === undefined)
    throw new UndeliveredMessage("gone", `no transport given takes ${decodedTransport.descriptor}`);
  return new Mailbox(
    object,
    await MailboxPublicKey.decode(object.data.key),
    decodedTransport.object,
    decodedTransport.transport,
  );
}

type DecodedTransport =
  | { readonly descriptor: Link<unknown>; readonly transport: Transport; readonly object: DataObject }
  | { readonly descriptor: Link<unknown>; readonly transport: undefined };

export function decodeTransport(blob: Blob, transports: readonly Transport[]): DecodedTransport {
  const object = new TaggedObject(blob);
  const { descriptor } = object;
  const transport = transports.find((each) => each.schema.link === descriptor);
  return transport === undefined
    ? { descriptor, transport }
    : { descriptor, transport, object: new DataObject(object, transport.schema) };
}
