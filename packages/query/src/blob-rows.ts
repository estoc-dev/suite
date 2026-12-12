import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  namedSchemaOf,
  type Schema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";

export const linkSchema = schema("Link", { link: link() });

export type LinkData = DataOf<typeof linkSchema>;

class HeldBlobs<F extends ValueMap = LinkData> extends DeclaredRows<F> {
  readonly of = "heldBlobs";
  readonly rowSchema: SchemaObject<F>;

  constructor(rowSchema: SchemaObject<F>) {
    super([]);
    this.rowSchema = rowSchema;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const heldBlobRows: HeldBlobs = new HeldBlobs(linkSchema);

/**
 * must: a queryable gives a blob the count of the blobs held up to it and with it under `place`, so a blob
 * is of each snapshot of at least that many. The store tells it, and the bytes do not.
 */
export const placedBlobSchema = schema("Placed Blob", {
  blob: link(),
  place: integer(),
  size: integer(),
  schema: optional(link<Schema>()),
});

export type PlacedBlobData = DataOf<typeof placedBlobSchema>;

/** must: `bytes` are those of `blob`, and `place` is its place among the blobs of the store that holds it. */
export function placedBlobOf(blob: Link<unknown>, place: number, bytes: Uint8Array): EncodedObject<PlacedBlobData> {
  const schemaNamed = namedSchemaOf(bytes);
  return encodeObject(placedBlobSchema, {
    blob: new LinkValue(blob),
    place,
    size: bytes.length,
    ...(schemaNamed === undefined ? {} : { schema: new LinkValue(schemaNamed) }),
  });
}

class PlacedBlobs<F extends ValueMap = PlacedBlobData> extends DeclaredRows<F> {
  readonly of = "placedBlobs";
  readonly rowSchema: SchemaObject<F>;

  constructor(rowSchema: SchemaObject<F>) {
    super([]);
    this.rowSchema = rowSchema;
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const placedBlobRows: PlacedBlobs = new PlacedBlobs(placedBlobSchema);

export type { HeldBlobs, PlacedBlobs };
