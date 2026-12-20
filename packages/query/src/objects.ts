import type { TaggedObject } from "@estoc/object";
import { Blobs, type classType, type memberType } from "./blobs.ts";
import type { Rows } from "./collection.ts";
import { heldObjectOfObject, type heldObjectSchema } from "./member-functions.ts";

export class Objects extends Blobs {
  declare readonly [memberType]: TaggedObject;
  declare readonly [classType]: Objects;

  objectRows(): Rows<typeof heldObjectSchema> {
    return heldObjectOfObject.membersOf(this);
  }
}
