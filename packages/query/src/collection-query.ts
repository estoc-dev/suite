import type { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import type { CommittedBlobs, CommittedRoots, HeldBlobs } from "./held-blobs.ts";
import type { ClosureOf, Input, MembersBoundTo } from "./input.ts";
import type {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import type { MembersOf } from "./members-of.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { LinkRows, RowsOfFunction } from "./rows-of-collection.ts";
import type { MembersLinkedAt, RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

export type CollectionQuery =
  | HeldBlobs
  | CommittedBlobs
  | CommittedRoots
  | Input
  | ClosureOf
  | MembersBoundTo
  | MembersOf
  | RowsOfFunction
  | LinkRows
  | MembersLinkedAt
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
