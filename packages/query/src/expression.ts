import type { ValueMap } from "@estoc/object";
import type { HeldBlobs, PlacedBlobs } from "./blob-rows.ts";
import type { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import type { RowsJoinedAt, RowsJoinedWhere, RowsLeftJoinedWhere, RowsReached } from "./joins.ts";
import type { RowsAtMost, RowsLacking, RowsUnion, RowsWhere, RowsWithin } from "./kept-rows.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { RowsOfFunction, RowsOfObjects, RowsOfSchema } from "./rows-of-links.ts";
import type { RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

export type RowsExpression<F extends ValueMap = ValueMap> =
  | HeldBlobs<F>
  | PlacedBlobs<F>
  | RowsOfSchema<F>
  | RowsOfFunction<F>
  | RowsOfObjects<F>
  | RowsWhere<F>
  | RowsTaking<F>
  | RowsUnion<F>
  | RowsJoinedAt<F>
  | RowsReached<F>
  | RowsJoinedWhere<F>
  | RowsLeftJoinedWhere<F>
  | RowsOrderedBy<F>
  | RowsUnnestedAt<F>
  | RowsWithin<F>
  | RowsAtMost<F>
  | RowsLacking<F>
  | RowsOfGroup<F>
  | RowsOfEachGroup<F>;
