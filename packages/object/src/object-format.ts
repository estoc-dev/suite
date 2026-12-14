import { decode, Tag } from "cbor2";
import type { Link } from "./link.ts";
import { NotAnObject, objectAtStartOf } from "./object-reader.ts";
import { LinkValue, ObjectValue, type ValueMap } from "./value.ts";
import { bytesOf, cborMapOf, cborValueOf, dataMapOf, objectTag, plainBytesOf } from "./value-encoding.ts";

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

/**
 * why: bytes that are anything but what is written for the fields they read as, in deterministic CBOR
 * ([RFC 8949 section 4.2.1](https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1)), are refused,
 * not normalized, so that fields have one encoding and an object one link.
 */
function refuseUnlessWritten(bytes: Uint8Array, written: Uint8Array): void {
  if (!isSame(written, bytes)) throw new Error("not in the deterministic encoding of RFC 8949");
}

let fieldsOfDecoded: (object: DecodedObject) => ValueMap;

/**
 * why: the data is held to deterministic CBOR only once it is read as fields. Until a schema reads it,
 * any CBOR value is read for its links alone, and a link names the bytes whatever value they encode.
 */
export class DecodedObject {
  readonly descriptor: Link<unknown>;
  readonly links: readonly Link<unknown>[];
  readonly #bytes: Uint8Array<ArrayBuffer>;
  #fields: ValueMap | undefined;

  constructor(bytes: Uint8Array) {
    const object = objectAtStartOf(bytes);
    if (object.length !== bytes.length) throw new NotAnObject("a blob of the object format is one object");
    this.descriptor = object.descriptor;
    this.links = object.links;
    this.#bytes = plainBytesOf(bytes);
  }

  static {
    fieldsOfDecoded = (object) => {
      object.#fields ??= object.#readFields();
      return object.#fields;
    };
  }

  #readFields(): ValueMap {
    // why: the constructor has read the bytes as the tag of an object, around its descriptor and its data.
    const { contents } = decode<Tag>(this.#bytes, { preferMap: true, ignoreGlobalTags: true });
    const [, data] = contents as [unknown, unknown];
    if (!(data instanceof Map)) throw new Error("the data of an object read by a schema is a map of its fields");
    const fields = dataMapOf(data);
    refuseUnlessWritten(this.#bytes, objectFormat.encode(new ObjectValue(this.descriptor, fields)));
    return fields;
  }
}

/** why: given to the objects of this package and not exported from it, so that fields are read by a schema alone. */
export function fieldsIn(object: DecodedObject): ValueMap {
  return fieldsOfDecoded(object);
}

export const objectFormat = {
  encode(object: ObjectValue): Uint8Array<ArrayBuffer> {
    return bytesOf(new Tag(objectTag, [cborValueOf(new LinkValue(object.descriptor)), cborMapOf(object.data)]));
  },
  decode(bytes: Uint8Array): DecodedObject {
    return new DecodedObject(bytes);
  },
  lengthOfObjectAtStart(bytes: Uint8Array): number {
    return objectAtStartOf(bytes).length;
  },
};
