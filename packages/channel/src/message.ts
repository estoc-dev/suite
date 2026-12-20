import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Blob,
  DataObject,
  type DataOf,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  type SchemaObject,
} from "@estoc/object";

export interface Message<F extends SchemaObject> {
  readonly data: DataOf<F>;
  readonly attachments: Reader;
}

export function decodeMessage<F extends SchemaObject>(message: Uint8Array, schema: F): Message<F> {
  const bundle = decodeBundle(message);
  return { data: new DataObject(bundle.root, schema).data, attachments: bundle };
}

/**
 * why: what attaches blobs gives the link to them, and they are not listed apart from the links, so that a
 * field is filled and what it links to is attached in one place.
 */
export type Attach = <T>(root: Link<T>, blobs: Iterable<Blob>) => LinkValue<T>;

export function attachObject<F extends SchemaObject>(
  attach: Attach,
  schema: F,
  data: NoInfer<DataOf<F>>,
): LinkValue<DataObject<F>> {
  const object = encodeObject(schema, data);
  return attach(object.link, [object]);
}

export class MessageWriter {
  readonly #attachments: Blob[] = [];

  readonly attach: Attach = (root, blobs) => {
    const attachments = [...blobs];
    if (!attachments.some((blob) => blob.link === root))
      throw new Error(`the blobs attached for ${root} do not hold it`);
    // why: an engine bounds how many arguments a function takes, and a whole bundle can hold more blobs than that.
    for (const blob of attachments) this.#attachments.push(blob);
    return new LinkValue(root);
  };

  encode<F extends SchemaObject>(schema: F, data: NoInfer<DataOf<F>>): Uint8Array<ArrayBuffer> {
    const object = encodeObject(schema, data);
    return encodeBundle(object.link, [object, ...this.#attachments]);
  }
}
