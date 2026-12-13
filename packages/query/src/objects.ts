import type { UntypedObject } from "@estoc/object";
import { Blobs, type classType, type memberType } from "./blobs.ts";
import { type HeldObjectData, heldObjectOfObject } from "./member-functions.ts";
import { membersOf } from "./members-of.ts";
import type { Rows } from "./rows.ts";

export class Objects extends Blobs {
  declare readonly [memberType]: UntypedObject;
  declare readonly [classType]: Objects;

  objectRows(): Rows<HeldObjectData> {
    return membersOf(this, heldObjectOfObject()).given;
  }
}
