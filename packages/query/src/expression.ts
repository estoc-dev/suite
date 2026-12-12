import type { HeldBlobs, PlacedBlobs } from "./blob-rows.ts";
import type { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import type {
  RowsJoinedAt,
  RowsJoinedAtClosureOf,
  RowsJoinedAtLinksOf,
  RowsJoinedWhere,
  RowsLeftJoinedWhere,
} from "./joins.ts";
import type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { RowsOfFunction, RowsOfObjects, RowsOfSchema } from "./rows-of-links.ts";
import type { RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

export type RowsExpression =
  | HeldBlobs
  | PlacedBlobs
  | RowsOfSchema
  | RowsOfFunction
  | RowsOfObjects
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
