import { encodeObject } from "@estoc/object";
import { type DataOf, schema } from "@estoc/schema";
import { type PlacedBlobData, placedBlobSchema } from "./blob-rows.ts";
import { Blobs, Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";

class HeldBlobs extends DeclaredRows<DataOf<typeof HeldBlobs.schema>> {
  static readonly schema = schema("Held Blobs", {});

  static async read(): Promise<Blobs> {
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

  static async read(): Promise<Rows<PlacedBlobData>> {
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
