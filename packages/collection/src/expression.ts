import type { ValueMap } from "@estoc/object";
import type {
  HeldBlobs,
  LinkData,
  PlacedBlobs,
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
  RowsOfObjects,
  RowsOfSchema,
  RowsOrderedBy,
  RowsReached,
  RowsTaking,
  RowsUnion,
  RowsWhere,
  RowsWithin,
} from "@estoc/query";

export interface BlobsHeld {
  readonly of: "blobs";
}

export interface LinksAt<R> {
  readonly of: "linksAt";
  readonly rows: R;
  readonly field: string;
}

/** why: rows are read of the links of the members themselves, as of those that rows of Link hold, so no row of Link is made of a member. */
export interface LinksOfMembers extends RowsGiven<LinkData> {
  readonly of: "linksOfMembers";
  readonly members: MembersExpression;
}

export type LinksRead = RowsExpression<LinkData> | LinksOfMembers;

export interface ResultsBehind {
  readonly of: "results";
  readonly rows: RowsExpression;
}

export interface GroupsBy {
  readonly of: "groups";
  readonly rows: RowsExpression;
  readonly field: string;
}

export type IndexRows<F extends ValueMap = ValueMap> = RowsOfFunction<LinksRead, F> | RowsOfObjects<LinksRead, F>;

export type RowsExpression<F extends ValueMap = ValueMap> =
  | HeldBlobs<F>
  | PlacedBlobs<F>
  | RowsOfSchema<LinksRead, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, RowsExpression, F>
  | RowsReached<RowsExpression, F>
  | RowsJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsLeftJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsOrderedBy<RowsExpression, F>
  | RowsOfItemsAt<RowsExpression, F>
  | RowsWithin<RowsExpression, F>
  | RowsAtMost<RowsExpression, F>
  | RowsLacking<RowsExpression, F>
  | RowsOfGroup<RowsExpression, F>
  | RowsOfEachGroup<RowsExpression, F>
  | IndexRows<F>;

/** why: rows are members as well, each by the link of the object it is kept as. */
export type MembersExpression = BlobsHeld | LinksAt<RowsExpression> | ResultsBehind | GroupsBy | RowsExpression;

export const membersAt = (links: LinksRead): MembersExpression =>
  links.of === "linksOfMembers" ? links.members : links;

function membersReadBy(members: MembersExpression): readonly MembersExpression[] {
  switch (members.of) {
    case "blobs":
    case "heldBlobs":
    case "placedBlobs":
    // why: the rows grouped are read by what gives rows of each group, whether or not those read the group.
    case "rowsOfGroup":
      return [];
    case "rowsOf":
    case "rowsOfFunction":
    case "rowsOfObjects":
      return [membersAt(members.links)];
    case "rowsUnion":
      return members.rows;
    case "rowsReached":
      return [members.left];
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
