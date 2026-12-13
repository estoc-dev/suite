import { type Bytes, encodeObject, LinkValue, type TypedObject, untypedObjectOf } from "@estoc/object";
import { type DataOf, integer, link, optional, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf } from "./linked-objects.ts";
import { blobMembers, rowMembersOf } from "./members.ts";

export const linkSchema = schema("Link", { link: link() });

/**
 * why: written apart from the data of `linkSchema`, as rows of Link given of a collection link to its members,
 * and a row of Link read of a blob tells nothing of what it links to.
 */
export type LinkData<T = unknown> = { readonly link: LinkValue<T> };

const heldBlobsKind = schema("Held Blobs", {});

class HeldBlobs extends DeclaredRows<DataOf<typeof heldBlobsKind>> {
  readonly of = "heldBlobs";
  readonly members = blobMembers;

  protected readonly linkedValues = [];
  readonly collectionDependencies = [];

  get object(): TypedObject<DataOf<typeof heldBlobsKind>> {
    return encodeObject(heldBlobsKind, {});
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const heldBlobRows: HeldBlobs = new HeldBlobs();

/**
 * must: a queryable gives a blob the count of the blobs held up to it and with it under `place`, so a blob
 * is of each snapshot of at least that many. The store tells it, and the bytes do not.
 */
export const placedBlobSchema = schema("Placed Blob", {
  blob: link(),
  place: integer(),
  size: integer(),
  schema: optional(link()),
});

export type PlacedBlobData = DataOf<typeof placedBlobSchema>;

/** must: `place` is the place of `blob` among the blobs of the store that holds it. */
export function placedBlobOf(blob: Bytes<unknown>, place: number): TypedObject<PlacedBlobData> {
  const kind = untypedObjectOf(blob)?.kind;
  return encodeObject(placedBlobSchema, {
    blob: new LinkValue(blob.link),
    place,
    size: blob.bytes.length,
    ...(kind === undefined ? {} : { schema: new LinkValue(kind) }),
  });
}

const placedBlobsKind = schema("Placed Blobs", {});

class PlacedBlobs extends DeclaredRows<DataOf<typeof placedBlobsKind>> {
  readonly of = "placedBlobs";
  readonly members = rowMembersOf(placedBlobSchema);

  protected readonly linkedValues = [];
  readonly collectionDependencies = [];

  get object(): TypedObject<DataOf<typeof placedBlobsKind>> {
    return encodeObject(placedBlobsKind, {});
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export const placedBlobRows: PlacedBlobs = new PlacedBlobs();

export type { HeldBlobs, PlacedBlobs };

export const kindsOfBlobRows = {
  heldBlobs: kindOf(heldBlobsKind, () => new HeldBlobs()),
  placedBlobs: kindOf(placedBlobsKind, () => new PlacedBlobs()),
};
