import type { Schema, ValueMap } from "@estoc/object";
import type { HeldBlobs, LinksAt, RowsJoinedAt, RowsOfSchema, RowsTaking, RowsUnion, RowsWhere } from "@estoc/query";
import type { Mapping } from "./mapping.ts";

export interface ResultsBehind {
  readonly of: "results";
  readonly rows: RowsExpression;
}

export interface GroupsBy {
  readonly of: "groups";
  readonly rows: RowsExpression;
  readonly field: string;
}

export interface RowsMapped<F extends ValueMap = ValueMap> {
  readonly of: "rowsMapped";
  readonly rowSchema: Schema<F>;
  readonly members: MembersExpression;
  readonly mapping: Mapping<F>;
}

export type RowsExpression<F extends ValueMap = ValueMap> =
  | RowsOfSchema<MembersExpression, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, MembersExpression, F>
  | RowsMapped<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression = HeldBlobs | LinksAt<RowsExpression> | ResultsBehind | GroupsBy | RowsExpression;

export function isMonotone(members: MembersExpression): boolean {
  switch (members.of) {
    case "blobs":
      return true;
    // why: a group holds every row of its value, so one read anywhere within may be none among more blobs.
    case "groups":
      return false;
    case "rowsOf":
    case "rowsMapped":
      return isMonotone(members.members);
    case "rowsUnion":
      return members.rows.every(isMonotone);
    case "rowsJoinedAt":
      return isMonotone(members.left) && isMonotone(members.right);
    default:
      return isMonotone(members.rows);
  }
}
