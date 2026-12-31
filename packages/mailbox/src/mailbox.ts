import {
  type Closure,
  DataObject,
  type DataOf,
  type Link,
  MisfitObject,
  Model,
  type SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import { DeserializeError } from "@hpke/core";
import { equalBytes } from "@noble/curves/utils.js";
import { MailboxPublicKey } from "./key.ts";
import type { mailboxSchema } from "./schema.ts";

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
   * - must: an implementation rejects with `UndeliveredMessage` when the ciphertext cannot be handed on, and as
   *   one to send `later` when no answer came within a time that it sets.
   * - must: a caller takes resolving only as the ciphertext handed on, not as a sign that the message
   *   arrived.
   */
  deliver(ciphertext: Uint8Array<ArrayBuffer>): Promise<void>;
}

/**
 * must: a transport picks the kind by what a sender can do next: `later` when the same can be sent
 * again later, as when the network is down or the mailbox is full; `gone` when the sender has no use
 * of the mailbox and another is needed, as when it takes nothing more or names a place that no route
 * reaches; `refused` when the mailbox takes others but not this one, as when it is too large.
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
    this.#route = implementation.routeTo(transport.data);
  }

  async send(closure: Closure): Promise<void> {
    await this.#route.deliver(await this.#key.seal(closure));
  }
}

/**
 * why: a Mailbox is written elsewhere, and one that this sender has no use of is turned back as gone however
 * that shows: its transport is not given, its transport object or its key does not read, or its transport has
 * no route to it.
 */
export async function readMailbox(object: DataObject<typeof mailboxSchema>, { transports }: Options): Promise<Mailbox> {
  const transportObject = await object.readLinkedObject(object.data.transport.link);
  const transport = transports.find((each) => each.schema.link === transportObject.type);
  if (transport === undefined) throw new UndeliveredMessage("gone", `no transport given takes ${transportObject.type}`);
  const checkedTransport = transport.schema.checkObject(transportObject);
  if (checkedTransport instanceof MisfitObject)
    throw new UndeliveredMessage("gone", `${transportObject.link} is no transport object: ${checkedTransport.reason}`);
  return new Mailbox(object, await decodePublicKey(object), checkedTransport, transport);
}

async function decodePublicKey(object: DataObject<typeof mailboxSchema>): Promise<MailboxPublicKey> {
  try {
    return await MailboxPublicKey.decode(object.data.key);
  } catch (error) {
    if (!(error instanceof DeserializeError)) throw error;
    throw new UndeliveredMessage("gone", `${object.link} holds no key to seal a message to`, { cause: error });
  }
}

type DecodedTransport =
  | { readonly type: Link<unknown>; readonly transport: Transport; readonly object: DataObject }
  | { readonly type: Link<unknown>; readonly transport: undefined };

export function decodeTransport(object: TaggedObject, transports: readonly Transport[]): DecodedTransport {
  const { type } = object;
  const transport = transports.find((each) => each.schema.link === type);
  return transport === undefined
    ? { type, transport }
    : { type, transport, object: new DataObject(object, transport.schema) };
}
