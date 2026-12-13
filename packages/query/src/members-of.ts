import { encodeObject, type TypedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { DeclaredRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";
import type { MemberFunction } from "./member-functions.ts";
import { isWithin, type Members, membersTold } from "./members.ts";

const membersOfKind = schema("Members Of", { collection: link(), function: link() });

/**
 * why: the function is given each member alone, and not the collection, so what is given of a union is what is
 * given of each collection put together.
 */
class MembersOf extends DeclaredRows<DataOf<typeof membersOfKind>> {
  readonly of = "membersOf";
  readonly collection: RowsExpression;
  readonly memberFunction: MemberFunction;
  readonly members: Members;

  constructor(object: TypedObject<DataOf<typeof membersOfKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.collection = linked.rowsAt(object.data.collection);
    this.memberFunction = linked.functionAt(object.data.function);
    this.members = this.memberFunction.membersGiven;
    const { membersTaken } = this.memberFunction;
    if (!isWithin(this.collection.members, membersTaken))
      throw new Error(
        `${membersTold(this.members)} are given of ${membersTold(membersTaken)}, and these are ${membersTold(this.collection.members)}`,
      );
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { MembersOf };

export const kindsOfMembersOf = { membersOf: kindOf(membersOfKind, MembersOf) };

export const membersOf = (collection: RowsExpression, memberFunction: MemberFunction): MembersOf =>
  new MembersOf(
    encodeObject(membersOfKind, { collection: linkTo(collection.object), function: linkTo(memberFunction.object) }),
    new LinkedObjects([collection], [], [], [memberFunction]),
  );
