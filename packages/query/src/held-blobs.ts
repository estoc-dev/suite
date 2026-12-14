import { encodeObject } from "@estoc/object";
import { type DataOf, schema } from "@estoc/schema";
import { recordSchema } from "@estoc/store";
import { type PlacedBlobData, placedBlobSchema } from "./blob-rows.ts";
import { Blobs, type Objects, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";

class HeldBlobs extends DeclaredRows<DataOf<typeof HeldBlobs.schema>> {
  static readonly schema = schema("Held Blobs", {});

  static async fromObject(): Promise<Blobs> {
    return new Blobs(new HeldBlobs());
  }

  readonly of = "heldBlobs";

  protected readonly linkedValues = [];
  readonly collectionDependencies = [];
  readonly object = encodeObject(HeldBlobs.schema, {});

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class PlacedBlobs extends DeclaredRows<DataOf<typeof PlacedBlobs.schema>> {
  static readonly schema = schema("Placed Blobs", {});

  static async fromObject(): Promise<Rows<PlacedBlobData>> {
    return new Rows(new PlacedBlobs(), placedBlobSchema);
  }

  readonly of = "placedBlobs";

  protected readonly linkedValues = [];
  readonly collectionDependencies = [];
  readonly object = encodeObject(PlacedBlobs.schema, {});

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { HeldBlobs, PlacedBlobs };

/**
 * - must: a blob may be an attachment or what a stranger sent as well as an object of the store's own.
 * - why: made in a module that the modules of the collections and of the kinds do not load, as those load each
 *   other, and a collection made at the top of one of them may come before the class it is of.
 */
export const heldBlobs: Blobs = new Blobs(new HeldBlobs());

/**
 * must: take no blob for an object of the schema it names, nor for one of the store's own, since anyone
 * can send a bundle with any blob in it.
 */
export const placedBlobs: Rows<PlacedBlobData> = new Rows(new PlacedBlobs(), placedBlobSchema);

/**
 * must: take no object for one that fits the schema it names, nor for one of the store's own, since
 * anyone can send a bundle with an object of any schema in it.
 */
export const heldObjects: Objects = heldBlobs.objects();

export const recordedStatements: Blobs = heldBlobs.rowsOf(recordSchema).blobsLinkedAt("object");
