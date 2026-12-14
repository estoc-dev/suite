import { encodeObject, type Reader, type TypedObject } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import type { Blobs } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { type LinkedValue, linkTo } from "./linked-values.ts";
import type { MemberFunction } from "./member-functions.ts";
import { functionAt, rowsDeclaredAt } from "./rows-declared-at.ts";

export class MembersOf extends DeclaredRows<DataOf<typeof MembersOf.schema>> {
  static readonly schema = schema("Members Of", { collection: link(), function: link() });

  static async read({ data }: MembersOf["object"], reader: Reader): Promise<Blobs> {
    return (await functionAt(reader, data.function.link)).membersOf(await rowsDeclaredAt(reader, data.collection.link));
  }

  readonly of = "membersOf";
  readonly collection: Blobs;
  readonly memberFunction: MemberFunction;
  readonly object: TypedObject<DataOf<typeof MembersOf.schema>>;

  constructor(collection: Blobs, memberFunction: MemberFunction) {
    super();
    this.collection = collection;
    this.memberFunction = memberFunction;
    this.object = encodeObject(MembersOf.schema, {
      collection: linkTo(collection.formula.object),
      function: linkTo(memberFunction.object),
    });
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.collection.formula, this.memberFunction];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.collection];
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}
