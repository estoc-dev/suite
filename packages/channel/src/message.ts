import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  DataObject,
  type DataOf,
  emptyScope,
  type Link,
  readReachedBlobs,
  type SchemaObject,
  type Scope,
  scopeHolding,
  type TaggedObject,
} from "@estoc/object";

/**
 * - must: `isKnownToHold` is true of a link only where the other end reads the blob there, and the closure of an
 *   object there, of what it holds, with no message that attaches them.
 * - must: `scope` gives the blobs that the other end leaves out of its messages as this end holds them.
 */
export interface SharedBlobs {
  readonly scope: Scope;
  isKnownToHold(link: Link<unknown>): boolean | Promise<boolean>;
}

export const noSharedBlobs: SharedBlobs = { scope: emptyScope, isKnownToHold: () => false };

export async function encodeMessage(object: TaggedObject, sharedBlobs: SharedBlobs): Promise<Uint8Array<ArrayBuffer>> {
  const blobs = await readReachedBlobs(object, (link) => sharedBlobs.isKnownToHold(link));
  return encodeBundle(object.link, blobs);
}

export class ReceivedMessage<F extends SchemaObject> {
  readonly #bundle: Bundle;
  readonly #schema: F;
  readonly #sharedBlobs: SharedBlobs;
  // why: read of the root alone, before the blobs that the message leaves out are asked for, so that a message
  // whose closure this end cannot read still tells which call it is of.
  readonly data: DataOf<F>;

  constructor(message: Uint8Array, schema: F, sharedBlobs: SharedBlobs) {
    this.#bundle = decodeBundle(message);
    this.#schema = schema;
    this.#sharedBlobs = sharedBlobs;
    this.data = schema.readData(this.#bundle.root);
  }

  async readObject(): Promise<DataObject<F>> {
    // why: read over the schema as well, which this end holds and the other end may leave out. Where the scope
    // reads a blob by a call, the reply to that call would otherwise ask for its own schema by one more call.
    const scope = this.#sharedBlobs.scope.joinedWith(scopeHolding(this.#schema));
    return new DataObject(await this.#bundle.readRootOver(scope), this.#schema);
  }
}
