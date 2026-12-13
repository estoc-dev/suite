import { encodeObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { type Blobs, membersTold } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { kindOf, LinkedObjects, linkTo, linkToCollection } from "./linked-objects.ts";
import { collectionGivenBy, type DeclaredFunction, type MemberFunction } from "./member-functions.ts";

const membersOfKind = schema("Members Of", { collection: link(), function: link() });

class MembersOf<C extends Blobs = Blobs> extends DeclaredRows<DataOf<typeof membersOfKind>> {
  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly given: C;

  constructor(collection: Blobs, memberFunction: MemberFunction & DeclaredFunction<never, C>) {
    super(
      encodeObject(membersOfKind, {
        collection: linkToCollection(collection),
        function: linkTo(memberFunction.object),
      }),
      new LinkedObjects([collection], [], [], [memberFunction]),
    );
    this.collection = collection;
    this.memberFunction = memberFunction;
    const declared: DeclaredFunction<never, C> = memberFunction;
    this.given = declared[collectionGivenBy](this);
    if (!memberFunction.takes(collection))
      throw new Error(`${membersTold(this.given)} are not given of ${membersTold(collection)}`);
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

export const membersOf = <T extends Blobs, C extends Blobs>(
  collection: T,
  memberFunction: MemberFunction & DeclaredFunction<T, C>,
): MembersOf<C> => new MembersOf(collection, memberFunction);
