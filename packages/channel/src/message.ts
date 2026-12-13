import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Bytes,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  type SchemaObject,
  TypedObject,
  type ValueMap,
} from "@estoc/object";

export interface Message<F extends ValueMap> {
  readonly data: F;
  readonly attachments: Reader;
}

export function decodeMessage<F extends ValueMap>(message: Uint8Array, schema: SchemaObject<F>): Message<F> {
  const bundle = decodeBundle(message);
  return { data: new TypedObject(bundle.root, schema).data, attachments: bundle };
}

/**
 * why: what attaches blobs gives the link to them, and they are not listed apart from the links, so that a
 * field is filled and what it links to is attached in one place.
 */
export type Attach = <T>(root: Link<T>, blobs: Iterable<Bytes<unknown>>) => LinkValue<T>;

export function attachObject<F extends ValueMap>(
  attach: Attach,
  schema: SchemaObject<F>,
  data: NoInfer<F>,
): LinkValue<TypedObject<F>> {
  const object = encodeObject(schema, data);
  return attach(object.link, [object]);
}

export class MessageWriter {
  readonly #attachments: Bytes<unknown>[] = [];

  readonly attach: Attach = (root, blobs) => {
    const attachments = [...blobs];
    if (!attachments.some((blob) => blob.link === root))
      throw new Error(`the blobs attached for ${root} do not hold it`);
    // why: an engine bounds how many arguments a function takes, and a whole bundle can hold more blobs than that.
    for (const blob of attachments) this.#attachments.push(blob);
    return new LinkValue(root);
  };

  encode<F extends ValueMap>(schema: SchemaObject<F>, data: NoInfer<F>): Uint8Array<ArrayBuffer> {
    const object = encodeObject(schema, data);
    return encodeBundle(object.link, [object, ...this.#attachments]);
  }
}
