import { encodeBundle } from "@estoc/bundle";
import {
  AbsentBlob,
  type Bytes,
  decodeObject,
  type EncodedObject,
  type Link,
  type Reader,
  readObject,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { sendableBlobs } from "@estoc/store";
import { publicKeyFrom, seal } from "./key.ts";
import { type MailboxData, mailboxSchema } from "./schema.ts";

/**
 * why: a transport carries ciphertexts even where it encrypts on its own: a message is kept, passed
 * on and can arrive late, so the layer from end to end is the same whatever carries it.
 */
export interface Transport<F extends ValueMap = ValueMap> {
  readonly schema: Schema<F>;
  /**
   * must: an implementation throws `UndeliveredMessage` when the transport object names a place that
   * no route reaches, so that a sender turns back that mailbox alone.
   */
  routeTo(transport: F): Route;
}

export interface Route {
  /**
   * - must: an implementation rejects with `UndeliveredMessage` when the ciphertext cannot be handed on.
   * - must: a caller takes resolving only as the ciphertext handed on: nothing confirms that a message
   *   arrived, and none is sent again.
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

export class Mailbox {
  readonly link: Link<EncodedObject<MailboxData>>;
  readonly #key: CryptoKey;
  readonly #route: Route;

  constructor(link: Link<EncodedObject<MailboxData>>, key: CryptoKey, route: Route) {
    this.link = link;
    this.#key = key;
    this.#route = route;
  }

  async send(root: Link<unknown>, blobs: Iterable<Bytes<unknown>>): Promise<void> {
    await this.#route.deliver(await seal(this.#key, encodeBundle(root, sendableBlobs(blobs))));
  }
}

/**
 * why: a mailbox whose transport is not given is out of reach as much as one that its transport has
 * no route to, so it too is turned back as gone, and a sender goes on to the others it is given.
 */
export async function mailboxAt(
  link: Link<EncodedObject<MailboxData>>,
  reader: Reader,
  { transports }: Options,
): Promise<Mailbox> {
  const { data } = await readObject(reader, link, mailboxSchema);
  if (data.key.length !== 32) throw new Error("a mailbox's key is an x25519 public key, 32 bytes");
  const transportLink = data.transport.link;
  const bytes = await reader.get(transportLink);
  if (bytes === undefined) throw new AbsentBlob(transportLink);
  const decoded = decodeTransport(bytes, transports);
  if (decoded.transport === undefined)
    throw new UndeliveredMessage("gone", `no transport given takes ${decoded.schema}`);
  const route = decoded.transport.routeTo(decoded.object.data);
  return new Mailbox(link, await publicKeyFrom(data.key), route);
}

type DecodedTransport =
  | { readonly schema: Link<Schema>; readonly transport: Transport; readonly object: EncodedObject }
  | { readonly schema: Link<Schema>; readonly transport: undefined };

export function decodeTransport(bytes: Bytes<EncodedObject>, transports: readonly Transport[]): DecodedTransport {
  const schema = schemaOf(bytes);
  const transport = transports.find((each) => each.schema.link === schema);
  return transport === undefined
    ? { schema, transport }
    : { schema, transport, object: decodeObject(bytes, transport.schema) };
}
