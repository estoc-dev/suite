import type { RowsOfEachGroup } from "./groups.ts";
import type { HeldBlobs, PlacedBlobs } from "./held-blobs.ts";
import type {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import type { RowsAtMost, RowsLacking, RowsOfGroup, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import type { MembersOf } from "./members-of.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { LinkRows, RowsOfFunction } from "./rows-of-members.ts";
import type { LinksAt, RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

export type RowsExpression =
  | HeldBlobs
  | PlacedBlobs
  | MembersOf
  | RowsOfFunction
  | LinkRows
  | LinksAt
  | RowsWhere
  | RowsTaking
  | RowsUnion
  | RowsJoinedAt
  | RowsJoinedAtLinksOf
  | RowsJoinedAtClosureOf
  | RowsJoinedWhere
  | RowsLeftJoinedWhere
  | RowsOrderedBy
  | RowsUnnestedAt
  | RowsWithin
  | RowsAtMost
  | RowsLacking
  | RowsOfGroup
  | RowsOfEachGroup;
