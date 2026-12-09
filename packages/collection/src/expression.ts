import type { Schema, ValueMap } from "@estoc/object";
import {
  type HeldBlobs,
  type LinksAt,
  type RowsJoinedAt,
  type RowsJoinedWhere,
  type RowsOfSchema,
  type RowsTaking,
  type RowsUnion,
  type RowsWhere,
  rowsOnSide,
} from "@estoc/query";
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
  | RowsJoinedAt<RowsExpression, F>
  | RowsJoinedWhere<RowsExpression, F>
  | RowsMapped<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression = HeldBlobs | LinksAt<RowsExpression> | ResultsBehind | GroupsBy | RowsExpression;

export function rowsLinkedAt(rows: RowsExpression, field: string): RowsExpression | undefined {
  switch (rows.of) {
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
      return rowsOnSide(rows, field);
    case "rowsWhere":
      return rowsLinkedAt(rows.rows, field);
    default:
      return undefined;
  }
}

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
    case "rowsJoinedWhere":
      return isMonotone(members.left) && isMonotone(members.right);
    default:
      return isMonotone(members.rows);
  }
}
