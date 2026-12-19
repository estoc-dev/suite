import type { Blob, Link } from "./link.ts";
import type { DataObject } from "./object.ts";
import type { ValueMap } from "./value.ts";

/**
 * - why: it holds its object rather than extending `DataObject`, so that schemas of other fields can read into
 *   one model, and the fields as written stay in `object.data` apart from the parts read from them.
 * - must: `blobs` is the closure of the object, less what the model holds by link alone without reading it.
 */
export abstract class Model<F extends ValueMap = ValueMap> {
  readonly object: DataObject<F>;
  abstract readonly blobs: readonly Blob[];

  constructor(object: DataObject<F>) {
    this.object = object;
  }

  get link(): Link<DataObject<F>> {
    return this.object.link;
  }
}
