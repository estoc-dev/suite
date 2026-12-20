import type { Blob, Link } from "./link.ts";
import type { DataObject } from "./object.ts";
import type { SchemaObject } from "./schema.ts";

/**
 * - why: it holds its object rather than extending `DataObject`, so that schemas of other fields can read into
 *   one model, and the fields as written stay in `object.data` apart from the parts read from them.
 * - must: `blobs` is the object, the closure of its schema and the `blobs` of each part the model reads. A link
 *   held without reading adds nothing.
 */
export abstract class Model<S extends SchemaObject = SchemaObject> {
  readonly object: DataObject<S>;
  abstract readonly blobs: readonly Blob[];

  constructor(object: DataObject<S>) {
    this.object = object;
  }

  get link(): Link<DataObject<S>> {
    return this.object.link;
  }
}
