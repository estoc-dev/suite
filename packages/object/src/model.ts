import type { Link } from "./link.ts";
import type { DataObject } from "./object.ts";
import type { SchemaObject } from "./schema.ts";

/**
 * why: it holds its object rather than extending `DataObject`, so that schemas of other fields can read into
 * one model, and the fields as written stay in `object.data` apart from the parts read from them.
 */
export abstract class Model<S extends SchemaObject = SchemaObject> {
  readonly object: DataObject<S>;

  constructor(object: DataObject<S>) {
    this.object = object;
  }

  get link(): Link<DataObject<S>> {
    return this.object.link;
  }
}
