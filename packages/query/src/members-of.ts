import { encodeObject, type TypedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { linkSchema } from "./blob-rows.ts";
import { DeclaredRows, kindOfRows } from "./declared-rows.ts";
import type { RowsExpression } from "./expression.ts";
import { LinkedObjects, linkTo } from "./linked-objects.ts";
import type { MemberFunction } from "./member-functions.ts";
import { isWithin, type Members, membersTold, rowMembersOf } from "./members.ts";

const membersOfKind = schema("Members Of", { collection: link(), function: link() });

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

const linkRowsKind = schema("Link Rows", { links: link() });

/** why: a row for each member, so that a collection of members that hold no fields is ordered and joined by the link. */
class LinkRows extends DeclaredRows<DataOf<typeof linkRowsKind>> {
  readonly of = "linkRows";
  readonly members = rowMembersOf(linkSchema);
  readonly links: RowsExpression;

  constructor(object: TypedObject<DataOf<typeof linkRowsKind>>, linked: LinkedObjects) {
    super(object, linked);
    this.links = linked.rowsAt(object.data.links);
  }

  rowsLinkedAt(field: string): RowsExpression | undefined {
    return field === "link" ? this.links : undefined;
  }
}

export type { LinkRows, MembersOf };

export const kindsOfMembersOf = {
  membersOf: kindOfRows(membersOfKind, MembersOf),
  linkRows: kindOfRows(linkRowsKind, LinkRows),
};

export const membersOf = (collection: RowsExpression, memberFunction: MemberFunction): MembersOf =>
  new MembersOf(
    encodeObject(membersOfKind, { collection: linkTo(collection.object), function: linkTo(memberFunction.object) }),
    new LinkedObjects([collection], [], [], [memberFunction]),
  );

export const linkRows = (links: RowsExpression): LinkRows =>
  new LinkRows(encodeObject(linkRowsKind, { links: linkTo(links.object) }), new LinkedObjects([links]));
