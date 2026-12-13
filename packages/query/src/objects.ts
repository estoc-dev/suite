import type { UntypedObject } from "@estoc/object";
import { Blobs, type classType, type memberType } from "./blobs.ts";
import type { Rows } from "./collection.ts";
import { type HeldObjectData, heldObjectOfObject } from "./member-functions.ts";

export class Objects extends Blobs {
  declare readonly [memberType]: UntypedObject;
  declare readonly [classType]: Objects;

  objectRows(): Rows<HeldObjectData> {
    return heldObjectOfObject.membersOf(this);
  }
}
