import type { Link, SchemaObject } from "@estoc/object";
import { type Blobs, type ClassOf, collectionLike, Rows, requireRows } from "./collection.ts";
import { type Grouping, RowsOfEachGroup, RowsOfGroup, rowsGroupedApartFrom } from "./groups.ts";
import { closureOf, requireTypeFitting } from "./input.ts";
import {
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
} from "./joins.ts";
import { collectionPutTogether, RowsWhere, rowsAtMost, rowsKeptBy, rowsLacking, rowsWithin } from "./kept-rows.ts";
import { orderedRowSchema, RowsOrderedBy } from "./ordering.ts";
import { linkRows, RowsOfFunction } from "./rows-of-collection.ts";
import { membersLinkedAt, RowsTaking } from "./taken-fields.ts";
import { RowsUnnestedAt, unnestedRowSchema } from "./unnesting.ts";

type GroupingsBound = ReadonlyMap<Link<unknown>, Grouping>;

/**
 * - why: the rows of a group are read of the grouping bound only within what is given of each group of it, which
 *   is where that grouping is bound. Elsewhere they stay as they are, as what gives the rows of each group there
 *   is declared outside the collection bound, and reads the input that is left.
 * - why: a grouping bound is kept apart from each other grouping that a group is read of within what is given of
 *   each of its groups, by the collection or by `input`. Those were told apart by their links, and bound they
 *   may be of the same rows, where the rows of a group told by one link would all be read of the inner grouping.
 */
function bindCollection(collection: Blobs, input: Blobs, groupingsBound: GroupingsBound): Blobs {
  const bind = (each: Blobs): Blobs => bindCollection(each, input, groupingsBound);
  const bindRows = (rows: Rows<SchemaObject>): Rows<SchemaObject> => {
    const bound = bind(rows);
    requireRows(bound);
    return bound;
  };
  const { query } = collection;
  switch (query.of) {
    case "input":
      requireTypeFitting(input, query.memberType);
      return input;
    case "closureOf":
      return closureOf(bind(query.collection));
    case "membersOf":
      return query.memberFunction.membersOf(bind(query.collection));
    case "rowsOfFunction":
      return new Rows(new RowsOfFunction(bind(query.collection), query.name, query.rowSchema), query.rowSchema);
    case "linkRows":
      return linkRows(bind(query.collection));
    case "membersLinkedAt":
      return membersLinkedAt(bindRows(query.rows), query.field);
    case "rowsUnion":
      return collectionPutTogether(query.rows.map(bind));
    case "rowsOfEachGroup": {
      const { rows, field, object } = query.grouping.query;
      const groupingsReadBeside = [
        ...input.query.groupsRead,
        ...query.membersGiven.query.groupsRead
          .filter((read) => read.query.object.link !== object.link)
          .map((read) => groupingsBound.get(read.query.object.link) ?? read),
      ];
      const grouping = rowsGroupedApartFrom(bindRows(rows), field, groupingsReadBeside);
      const membersGiven = bindCollection(
        query.membersGiven,
        input,
        new Map([...groupingsBound, [object.link, grouping]]),
      );
      return collectionLike(membersGiven, new RowsOfEachGroup(grouping, membersGiven));
    }
    case "rowsOfGroup": {
      const grouping = groupingsBound.get(query.grouping.query.object.link);
      return grouping === undefined ? collection : rowsKeptBy(new RowsOfGroup(grouping));
    }
    case "rowsTaking":
      return new Rows(new RowsTaking(bindRows(query.rows), query.rowSchema, query.taken), query.rowSchema);
    case "rowsJoinedAt":
      return rowsJoinedAt(bindRows(query.left), query.field, bind(query.right));
    case "rowsJoinedAtLinksOf":
      return rowsJoinedAtLinksOf(bindRows(query.left), query.field);
    case "rowsJoinedAtClosureOf":
      return rowsJoinedAtClosureOf(bindRows(query.left), query.field);
    case "rowsJoinedWhere":
      return rowsJoinedWhere(bindRows(query.left), bindRows(query.right), query.same);
    case "rowsLeftJoinedWhere":
      return rowsLeftJoinedWhere(bindRows(query.left), bindRows(query.right), query.same);
    case "rowsOrderedBy":
      return new Rows(new RowsOrderedBy(bindRows(query.rows), query.by), orderedRowSchema());
    case "rowsUnnestedAt":
      return new Rows(new RowsUnnestedAt(bindRows(query.rows), query.field), unnestedRowSchema());
    case "rowsWhere":
      return rowsKeptBy(new RowsWhere(bindRows(query.rows), query.field, query.value));
    case "rowsWithin":
      return rowsWithin(bindRows(query.rows), query.field, query.start, query.end);
    case "rowsAtMost":
      return rowsAtMost(bindRows(query.rows), query.field, query.boundField);
    case "rowsLacking":
      return rowsLacking(bindRows(query.rows), query.field);
  }
}

export const collectionBoundTo = <C extends Blobs>(collection: C, input: Blobs): ClassOf<C> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the collection is declared as it was, of members that fit each type it reads its input as, so it is of its class or a narrower one.
  bindCollection(collection, input, new Map()) as ClassOf<C>;
