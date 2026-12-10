import type { ValueMap } from "@estoc/object";
import type {
  HeldBlobs,
  LinksAt,
  RowsAtMost,
  RowsGiven,
  RowsJoinedAt,
  RowsJoinedWhere,
  RowsLacking,
  RowsLeftJoinedWhere,
  RowsOfEachGroup,
  RowsOfFunction,
  RowsOfGroup,
  RowsOfItemsAt,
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
  | RowsJoinedWhere<RowsExpression, F>
  | RowsLeftJoinedWhere<RowsExpression, F>
  | RowsOrderedBy<RowsExpression, F>
  | RowsOfItemsAt<RowsExpression, F>
  | RowsWithin<RowsExpression, F>
  | RowsAtMost<RowsExpression, F>
  | RowsLacking<RowsExpression, F>
  | RowsOfGroup<RowsExpression, F>
  | RowsOfEachGroup<RowsExpression, F>
  | IndexRows<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression = HeldBlobs | LinksAt<RowsExpression> | ResultsBehind | GroupsBy | RowsExpression;

function membersReadBy(members: MembersExpression): readonly MembersExpression[] {
  switch (members.of) {
    case "blobs":
    // why: the rows grouped are read by what gives rows of each group, whether or not those read the group.
    case "rowsOfGroup":
      return [];
    case "rowsOf":
    case "rowsOfFunction":
    case "rowsOfObjects":
      return [members.members];
    case "rowsUnion":
      return members.rows;
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere":
      return [members.left, members.right];
    case "rowsOfEachGroup":
      return [members.group.rows, members.rows];
    default:
      return [members.rows];
  }
}

export const membersReadWithin = (members: MembersExpression): readonly MembersExpression[] => [
  members,
  ...membersReadBy(members).flatMap(membersReadWithin),
];

export function isMonotone(members: MembersExpression): boolean {
  switch (members.of) {
    // why: a group holds every row of its value, so one read anywhere within may be none among more blobs.
    case "groups":
      return false;
    // why: an ordered row holds the index of its row, which is another once a row comes before that one.
    case "rowsOrderedBy":
      return false;
    // why: an entry that leaves `right` out is none once a row on the right holds the same as its row on the left.
    case "rowsLeftJoinedWhere":
      return false;
    default:
      return membersReadBy(members).every(isMonotone);
  }
}

export function refuseGroupOutside({ rowSchema }: RowsOfGroup<RowsExpression>): never {
  throw new Error(`the rows of a group of ${rowSchema.document.title} are read outside what is given of each group`);
}

export function requireEachGroupAtHand(
  members: MembersExpression,
  groupsAtHand: readonly RowsOfGroup<RowsExpression>[] = [],
): void {
  if (members.of === "rowsOfEachGroup") {
    requireEachGroupAtHand(members.group.rows, groupsAtHand);
    requireEachGroupAtHand(members.rows, [...groupsAtHand, members.group]);
    return;
  }
  if (members.of === "rowsOfGroup" && !groupsAtHand.includes(members)) refuseGroupOutside(members);
  for (const read of membersReadBy(members)) requireEachGroupAtHand(read, groupsAtHand);
}
