import { encodeObject } from "@estoc/object";
import { schema } from "@estoc/schema";
import { committedBlobSchema, committedRootSchema } from "./blob-rows.ts";
import { Blobs, Rows } from "./collection.ts";
import { CollectionDerivation } from "./collection-derivation.ts";
import { blobType, rowType } from "./member-type.ts";

class HeldBlobs extends CollectionDerivation<typeof HeldBlobs.schema> {
  static readonly schema = schema("Held Blobs", {});

  static async read(): Promise<Blobs> {
    return new Blobs(new HeldBlobs());
  }

  readonly of = "heldBlobs";
  readonly memberType = blobType;
  readonly object = encodeObject(HeldBlobs.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class CommittedBlobs extends CollectionDerivation<typeof CommittedBlobs.schema> {
  static readonly schema = schema("Committed Blobs", {});

  static async read(): Promise<Rows<typeof committedBlobSchema>> {
    return new Rows(new CommittedBlobs(), committedBlobSchema);
  }

  readonly of = "committedBlobs";
  readonly memberType = rowType(committedBlobSchema);
  readonly object = encodeObject(CommittedBlobs.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

class CommittedRoots extends CollectionDerivation<typeof CommittedRoots.schema> {
  static readonly schema = schema("Committed Roots", {});

  static async read(): Promise<Rows<typeof committedRootSchema>> {
    return new Rows(new CommittedRoots(), committedRootSchema);
  }

  readonly of = "committedRoots";
  readonly memberType = rowType(committedRootSchema);
  readonly object = encodeObject(CommittedRoots.schema, {});

  constructor() {
    super([]);
  }

  collectionLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export { CommittedBlobs, CommittedRoots, HeldBlobs };
