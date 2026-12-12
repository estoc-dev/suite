import { type EncodedObject, encodeObject, type Link, LinkValue, namedSchemaOf, type Schema } from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import { LinkedObjects } from "./linked-objects.ts";

export const linkSchema = schema("Link", { link: link() });

export type LinkData = DataOf<typeof linkSchema>;

const heldBlobsKind = schema("Held Blobs", {});

class HeldBlobs extends DeclaredRows<DataOf<typeof heldBlobsKind>> {
  readonly of = "heldBlobs";
  readonly rowSchema = linkSchema;

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const heldBlobRows: HeldBlobs = new HeldBlobs(encodeObject(heldBlobsKind, {}), new LinkedObjects([]));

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

const placedBlobsKind = schema("Placed Blobs", {});

class PlacedBlobs extends DeclaredRows<DataOf<typeof placedBlobsKind>> {
  readonly of = "placedBlobs";
  readonly rowSchema = placedBlobSchema;

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const placedBlobRows: PlacedBlobs = new PlacedBlobs(encodeObject(placedBlobsKind, {}), new LinkedObjects([]));

export type { HeldBlobs, PlacedBlobs };

export const kindsOfBlobRows = {
  heldBlobs: kindOfRows(heldBlobsKind, HeldBlobs),
  placedBlobs: kindOfRows(placedBlobsKind, PlacedBlobs),
};
