import type { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import type { ClosureOf, Input } from "./input.ts";
import type {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import type { LinkRows } from "./link-rows.ts";
import type { MembersOf } from "./members-of.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { MembersLinkedAt, RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

export type QueryNode =
  | Input
  | ClosureOf
  | MembersOf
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
