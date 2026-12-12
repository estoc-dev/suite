import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Bytes,
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";

export interface Message<F extends ValueMap> {
  readonly data: F;
  readonly attachments: Reader;
}

export function decodeMessage<F extends ValueMap>(message: Uint8Array, schema: Schema<F>): Message<F> {
  const bundle = decodeBundle(message);
  return { data: decodeObject(bundle.root, schema).data, attachments: bundle };
}

/**
 * why: a message is given no list of its attachments apart from its links, as one that it links to could be
 * left out of that and would be missed only at the other end.
 */
export type Attach = <T>(root: Link<T>, blobs: Iterable<Bytes<unknown>>) => LinkValue<T>;

export class MessageWriter {
  readonly #attachments: Bytes<unknown>[] = [];

  readonly attach: Attach = (root, blobs) => {
    const attachments = [...blobs];
    if (!attachments.some((blob) => linkOf(blob) === root))
      throw new Error(`the blobs attached for ${root} do not hold it`);
    this.#attachments.push(...attachments);
    return new LinkValue(root);
  };

  attachObject<F extends ValueMap>(schema: Schema<F>, data: F): LinkValue<EncodedObject<F>> {
    const object = encodeObject(schema, data);
    return this.attach(object.link, [object.bytes]);
  }

  encode<F extends ValueMap>(schema: Schema<F>, data: F): Uint8Array<ArrayBuffer> {
    const { link, bytes } = encodeObject(schema, data);
    return encodeBundle(link, [bytes, ...this.#attachments]);
  }
}
