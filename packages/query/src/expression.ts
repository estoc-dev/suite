import type { ValueMap } from "@estoc/object";
import type { HeldBlobs, LinkData, PlacedBlobs } from "./blob-rows.ts";
import type { RowsOfEachGroup, RowsOfGroup } from "./groups.ts";
import type { RowsJoinedAt, RowsJoinedWhere, RowsLeftJoinedWhere, RowsReached } from "./joins.ts";
import {
  type RowsAtMost,
  type RowsLacking,
  type RowsUnion,
  type RowsWhere,
  type RowsWithin,
  rowsUnion,
} from "./kept-rows.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { RowsGiven } from "./rows-given.ts";
import type { RowsOfFunction, RowsOfObjects, RowsOfSchema } from "./rows-of-links.ts";
import type { RowsTaking } from "./taken-fields.ts";
import type { RowsUnnestedAt } from "./unnesting.ts";

/**
 * must: one is made by what this package gives alone, which holds each field named to the rows read,
 * since a queryable may read it without checking them again.
 */
export type RowsExpression<F extends ValueMap = ValueMap> =
  | HeldBlobs<F>
  | PlacedBlobs<F>
  | RowsOfSchema<RowsExpression<LinkData>, F>
  | RowsOfFunction<RowsExpression<LinkData>, F>
  | RowsOfObjects<RowsExpression<LinkData>, F>
  | RowsWhere<RowsExpression, F>
  | RowsTaking<RowsExpression, F>
  | RowsUnion<RowsExpression, F>
  | RowsJoinedAt<RowsExpression, RowsExpression, F>
  | RowsReached<RowsExpression, F>
  | RowsJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsLeftJoinedWhere<RowsExpression, RowsExpression, F>
  | RowsOrderedBy<RowsExpression, F>
  | RowsUnnestedAt<RowsExpression, F>
  | RowsWithin<RowsExpression, F>
  | RowsAtMost<RowsExpression, F>
  | RowsLacking<RowsExpression, F>
  | RowsOfGroup<RowsExpression, F>
  | RowsOfEachGroup<RowsExpression, F>;

type RowsOfAnyKind = RowsGiven & { readonly of: string };

/**
 * - why: the rows linked to are told as any rows of the tree. Were their type inferred of the rows given,
 *   a side of a join would be told to be of the kind of the rows compared over that join.
 * - why: a queryable may put kinds of its own among those declared here, and of the rows of such a tree
 *   no more is told than the schema they give.
 * - must: such a queryable gives no kind of its own a name declared here, and makes the kinds declared
 *   here by what this package gives, which holds the rows they read to give a schema.
 */
export function rowsLinkedAt(rows: RowsExpression, field: string): RowsExpression | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined;
export function rowsLinkedAt(rows: RowsOfAnyKind, field: string): RowsGiven | undefined {
  switch (rows.of) {
    case "rowsReached":
      return field === "left" ? (rows as RowsReached<RowsOfAnyKind>).left : undefined;
    case "rowsJoinedAt":
    case "rowsJoinedWhere":
    case "rowsLeftJoinedWhere": {
      const { left, right } = rows as
        | RowsJoinedAt<RowsOfAnyKind, RowsOfAnyKind>
        | RowsJoinedWhere<RowsOfAnyKind, RowsOfAnyKind>;
      if (field === "left") return left;
      return field === "right" ? right : undefined;
    }
    case "rowsOrderedBy":
    case "rowsUnnestedAt":
      return field === "row" ? (rows as RowsOrderedBy<RowsOfAnyKind> | RowsUnnestedAt<RowsOfAnyKind>).rows : undefined;
    case "rowsTaking": {
      const { rows: rowsRead, taken } = rows as RowsTaking<RowsOfAnyKind>;
      const takenValue = taken.find(([rowField]) => rowField === field)?.[1];
      if (takenValue?.take === "link") return rowsRead;
      return takenValue?.take === "field" ? rowsLinkedAt(rowsRead, takenValue.name) : undefined;
    }
    case "rowsUnion":
      return rowsLinkedAtEach((rows as RowsUnion<RowsOfAnyKind>).rows, field);
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsLacking":
    case "rowsOfGroup":
      return rowsLinkedAt((rows as RowsWhere<RowsOfAnyKind> | RowsWithin<RowsOfAnyKind>).rows, field);
    default:
      return undefined;
  }
}

/**
 * why: rows put together link to those that each of them links to, put together as well, which one union
 * holds only where they are of one schema.
 */
function rowsLinkedAtEach(rowsPutTogether: readonly RowsOfAnyKind[], field: string): RowsGiven | undefined {
  const [first, ...others] = rowsPutTogether.map((rows) => rowsLinkedAt(rows, field));
  if (first === undefined) return undefined;
  const othersOfOneSchema = others.filter((each): each is RowsGiven => each?.rowSchema.link === first.rowSchema.link);
  return othersOfOneSchema.length === others.length ? rowsUnion([first, ...othersOfOneSchema]) : undefined;
}

/**
 * why: told by the kind of the rows and not by the rows `row` links to, as the rows unnested of an array
 * link to a row under `row` and hold an index, which is the place of an item in that array alone.
 */
export function orderingOf(rows: RowsOfAnyKind): RowsOrderedBy<RowsGiven> {
  switch (rows.of) {
    case "rowsOrderedBy":
      return rows as RowsOrderedBy<RowsGiven>;
    case "rowsWhere":
    case "rowsWithin":
    case "rowsAtMost":
    case "rowsOfGroup":
      return orderingOf((rows as RowsWhere<RowsOfAnyKind> | RowsWithin<RowsOfAnyKind>).rows);
    default:
      throw new Error(`rows of ${rows.rowSchema.title} are not those of one ordering`);
  }
}
