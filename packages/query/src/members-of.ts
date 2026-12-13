import { encodeObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { Blobs } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, LinkedObjects, linkTo } from "./linked-objects.ts";
import type { MemberFunction } from "./member-functions.ts";
import { isWithin, type Members, membersTold } from "./members.ts";

const membersOfKind = schema("Members Of", { collection: link(), function: link() });

class MembersOf extends DeclaredRows<DataOf<typeof membersOfKind>> {
  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly members: Members;

  constructor(collection: Blobs, memberFunction: MemberFunction) {
    super(
      encodeObject(membersOfKind, {
        collection: linkTo(collection.expression.object),
        function: linkTo(memberFunction.object),
      }),
      new LinkedObjects([collection], [], [], [memberFunction]),
    );
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.members = memberFunction.membersGiven;
    const { membersTaken } = memberFunction;
    const { members } = collection.expression;
    if (!isWithin(members, membersTaken))
      throw new Error(
        `${membersTold(this.members)} are given of ${membersTold(membersTaken)}, and these are ${membersTold(members)}`,
      );
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { MembersOf };

export const kindsOfMembersOf = {
  membersOf: kindOf(
    membersOfKind,
    ({ data }, linked) => new MembersOf(linked.collectionAt(data.collection), linked.functionAt(data.function)),
  ),
};

export const membersOf = (collection: Blobs, memberFunction: MemberFunction): MembersOf =>
  new MembersOf(collection, memberFunction);
