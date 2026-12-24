import { DecodedObject } from "./decoded-object.ts";
import { Blob } from "./link.ts";

function tryDecodeObject(bytes: Uint8Array): DecodedObject | undefined {
  try {
    return new DecodedObject(bytes);
  } catch {
    return undefined;
  }
}

/**
 * why: refuses the bytes of an object, so that what tells an object from another blob asks its class and
 * decodes nothing.
 */
export class PlainBlob extends Blob {
  constructor(bytes: Uint8Array) {
    super(bytes);
    if (tryDecodeObject(bytes) !== undefined) throw new Error(`${this.link} is an object, not a plain blob`);
  }
}

export function decodeBlob(bytes: Uint8Array): Blob {
  return tryDecodeObject(bytes) ?? new PlainBlob(bytes);
}
