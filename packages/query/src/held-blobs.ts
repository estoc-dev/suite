import { encodeObject } from "@estoc/object";
import { type DataOf, schema } from "@estoc/schema";
import { recordSchema } from "@estoc/store";
import { type PlacedBlobData, placedBlobSchema } from "./blob-rows.ts";
import { Blobs, type Objects, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, LinkedObjects } from "./linked-objects.ts";

const heldBlobsKind = schema("Held Blobs", {});

class HeldBlobs extends DeclaredRows<DataOf<typeof heldBlobsKind>> {
  readonly of = "heldBlobs";
  readonly given = new Blobs(this);

  constructor() {
    super(encodeObject(heldBlobsKind, {}), new LinkedObjects([]));
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

const placedBlobsKind = schema("Placed Blobs", {});

class PlacedBlobs extends DeclaredRows<DataOf<typeof placedBlobsKind>> {
  readonly of = "placedBlobs";
  readonly given = new Rows(this, placedBlobSchema);

  constructor() {
    super(encodeObject(placedBlobsKind, {}), new LinkedObjects([]));
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { HeldBlobs, PlacedBlobs };

export const kindsOfHeldBlobs = {
  heldBlobs: kindOf(heldBlobsKind, () => new HeldBlobs()),
  placedBlobs: kindOf(placedBlobsKind, () => new PlacedBlobs()),
};

/**
 * - must: a blob may be an attachment or what a stranger sent as well as an object of the store's own.
 * - why: made in a module that the modules of the collections and of the kinds do not load, as those load each
 *   other, and a collection made at the top of one of them may come before the class it is of.
 */
export const heldBlobs: Blobs = new HeldBlobs().given;

/**
 * must: take no blob for an object of the schema it names, nor for one of the store's own, since anyone
 * can send a bundle with any blob in it.
 */
export const placedBlobs: Rows<PlacedBlobData> = new PlacedBlobs().given;

/**
 * must: take no object for one that fits the schema it names, nor for one of the store's own, since
 * anyone can send a bundle with an object of any schema in it.
 */
export const heldObjects: Objects = heldBlobs.objects();

export const recordedStatements: Blobs = heldBlobs.rowsOf(recordSchema).blobsLinkedAt("object");
