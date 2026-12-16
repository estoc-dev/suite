import { encodeObject } from "@estoc/object";
import { type DataOf, schema } from "@estoc/schema";
import { type CommittedBlobData, committedBlobSchema } from "./blob-rows.ts";
import { Blobs, Rows } from "./collection.ts";
import { CollectionDerivation } from "./collection-derivation.ts";

class HeldBlobs extends CollectionDerivation<DataOf<typeof HeldBlobs.schema>> {
  static readonly schema = schema("Held Blobs", {});

  static async read(): Promise<Blobs> {
    return new Blobs(new HeldBlobs());
  }

  readonly of = "heldBlobs";

  protected readonly linkedValues = [];
  readonly object = encodeObject(HeldBlobs.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class CommittedBlobs extends CollectionDerivation<DataOf<typeof CommittedBlobs.schema>> {
  static readonly schema = schema("Committed Blobs", {});

  static async read(): Promise<Rows<CommittedBlobData>> {
    return new Rows(new CommittedBlobs(), committedBlobSchema);
  }

  readonly of = "committedBlobs";

  protected readonly linkedValues = [];
  readonly object = encodeObject(CommittedBlobs.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { CommittedBlobs, HeldBlobs };
