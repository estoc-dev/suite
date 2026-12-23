import { Tag } from "cbor2";
import { CborMap } from "./cbor.ts";
import { DecodedObject, dataOfObject, linkTag, objectTag } from "./decoded-object.ts";
import { Blob, digestOf } from "./link.ts";
import { heldBlobsOfObject, readerOfObject, type TaggedObject } from "./tagged-object.ts";
import { ObjectValue, Reference, type ValueMap } from "./value.ts";
import { bytesOf, cborMapOf, dataMapOf } from "./value-encoding.ts";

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

function decodeObject(bytes: Uint8Array): DecodedObject {
  return new DecodedObject(new Blob(bytes));
}

export const objectFormat = {
  encode(object: ObjectValue): Uint8Array<ArrayBuffer> {
    const bytes = bytesOf(new Tag(objectTag, [new Tag(linkTag, digestOf(object.type)), cborMapOf(object.data)]));
    // why: what is written is read back rather than measured as it is written, so that one reading decides what an object is.
    try {
      decodeObject(bytes);
    } catch (cause) {
      throw new Error("the object nests too deep to be read", { cause });
    }
    return bytes;
  },
  decode(bytes: Uint8Array): DecodedObject {
    return decodeObject(bytes);
  },
};

export function readFields(object: TaggedObject): ValueMap {
  const data = dataOfObject(object);
  if (!(data instanceof CborMap)) throw new Error("the data of an object read by a schema is a map of its fields");
  const fields = dataMapOf(data, (link) => {
    const blob = heldBlobsOfObject(object).get(link);
    return blob === undefined ? new Reference(link, readerOfObject(object)) : Reference.fromBlob(blob);
  });
  refuseUnlessWritten(object.bytes, objectFormat.encode(new ObjectValue(object.type, fields)));
  return fields;
}
