import type { Schema, ValueMap } from "@estoc/object";
import type { HeldBlobs, LinksAt, RowsOfSchema, RowsTaking, RowsWhere } from "@estoc/query";
import type { Mapping } from "./mapping.ts";

export interface LinkedBlob {
  readonly of: "linkedBlob";
}

export interface ResultsBehind {
  readonly of: "results";
  readonly rows: RowsExpression;
}

export interface GroupsBy {
  readonly of: "groups";
  readonly rows: RowsExpression;
  readonly field: string;
}

export interface RowsUnion<F extends ValueMap = ValueMap> {
  readonly of: "rowsUnion";
  readonly rowSchema: Schema<F>;
  readonly rows: readonly RowsExpression[];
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
  | RowsUnion<F>
  | RowsMapped<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression =
  | HeldBlobs
  | LinkedBlob
  | LinksAt<RowsExpression>
  | ResultsBehind
  | GroupsBy
  | RowsExpression;

export function isMonotone(members: MembersExpression): boolean {
  switch (members.of) {
    case "blobs":
    case "linkedBlob":
      return true;
    // why: a group holds every row of its value, so one read anywhere within may be none among more blobs.
    case "groups":
      return false;
    case "rowsOf":
    case "rowsMapped":
      return isMonotone(members.members);
    case "rowsUnion":
      return members.rows.every(isMonotone);
    default:
      return isMonotone(members.rows);
  }
}
