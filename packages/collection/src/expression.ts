import type { ValueMap } from "@estoc/object";
import type {
  HeldBlobs,
  LinksAt,
  RowsGiven,
  RowsJoinedAt,
  RowsOfEachGroup,
  RowsOfFunction,
  RowsOfGroup,
  RowsOfSchema,
  RowsOrderedBy,
  RowsTaking,
  RowsUnion,
  RowsWhere,
  RowsWithin,
} from "@estoc/query";

export interface ResultsBehind {
  readonly of: "results";
  readonly rows: RowsExpression;
}

export interface GroupsBy {
  readonly of: "groups";
  readonly rows: RowsExpression;
  readonly field: string;
}

export interface RowsOfObjects<F extends ValueMap = ValueMap> extends RowsGiven<F> {
  readonly of: "rowsOfObjects";
  readonly members: MembersExpression;
}

export type IndexRows<F extends ValueMap = ValueMap> = RowsOfFunction<MembersExpression, F> | RowsOfObjects<F>;

export type RowsExpression<F extends ValueMap = ValueMap> =
  | RowsOfSchema<MembersExpression, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, MembersExpression, F>
  | RowsOrderedBy<RowsExpression, F>
  | RowsWithin<RowsExpression, F>
  | RowsOfGroup<RowsExpression, F>
  | RowsOfEachGroup<RowsExpression, F>
  | IndexRows<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression = HeldBlobs | LinksAt<RowsExpression> | ResultsBehind | GroupsBy | RowsExpression;

export function isMonotone(members: MembersExpression): boolean {
  switch (members.of) {
    case "blobs":
      return true;
    // why: a group holds every row of its value, so one read anywhere within may be none among more blobs.
    case "groups":
      return false;
    // why: an ordered row holds the index of its row, which is another once a row comes before that one.
    case "rowsOrderedBy":
      return false;
    case "rowsOf":
    case "rowsOfFunction":
    case "rowsOfObjects":
      return isMonotone(members.members);
    case "rowsUnion":
      return members.rows.every(isMonotone);
    case "rowsJoinedAt":
      return isMonotone(members.left) && isMonotone(members.right);
    default:
      return isMonotone(members.rows);
  }
}
