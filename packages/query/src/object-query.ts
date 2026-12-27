import type { TaggedObject } from "@estoc/object";
import { heldObjectOfObject, type heldObjectSchema } from "./member-functions.ts";
import type { RowQuery } from "./queries.ts";
import { type classType, type memberType, Query } from "./query.ts";

export class ObjectQuery extends Query {
  declare readonly [memberType]: TaggedObject;
  declare readonly [classType]: ObjectQuery;

  objectRows(): RowQuery<typeof heldObjectSchema> {
    return heldObjectOfObject.membersOf(this);
  }
}
