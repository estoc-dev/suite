import type { Link, SchemaObject } from "@estoc/object";
import { type Grouping, RowsOfEachGroup, RowsOfGroup, rowsGroupedApartFrom } from "./groups.ts";
import { closureOf, requireTypeFitting } from "./input.ts";
import {
  rowsJoinedAt,
  rowsJoinedAtClosureOf,
  rowsJoinedAtLinksOf,
  rowsJoinedWhere,
  rowsLeftJoinedWhere,
} from "./joins.ts";
import { RowsWhere, rowsAtMost, rowsKeptBy, rowsLacking, rowsWithin, uniteQueries } from "./kept-rows.ts";
import { orderedRowSchema, RowsOrderedBy } from "./ordering.ts";
import { type ClassOf, type Query, queryLike, RowQuery, requireRowQuery } from "./queries.ts";
import { linkRows, RowsOfFunction } from "./rows-of-collection.ts";
import { membersLinkedAt, RowsTaking } from "./taken-fields.ts";
import { RowsUnnestedAt, unnestedRowSchema } from "./unnesting.ts";

type GroupingsBound = ReadonlyMap<Link<unknown>, Grouping>;

/**
 * - why: the rows of a group are read of the grouping bound only within what is given of each group of it, which
 *   is where that grouping is bound. Elsewhere they stay as they are, as what gives the rows of each group there
 *   is declared outside the query bound, and reads the input that is left.
 * - why: a grouping bound is kept apart from each other grouping that a group is read of within what is given of
 *   each of its groups, by the query or by `input`. Those were told apart by their links, and bound they
 *   may be of the same rows, where the rows of a group told by one link would all be read of the inner grouping.
 */
function bindQuery(query: Query, input: Query, groupingsBound: GroupingsBound): Query {
  const bind = (each: Query): Query => bindQuery(each, input, groupingsBound);
  const bindRows = (rows: RowQuery<SchemaObject>): RowQuery<SchemaObject> => {
    const bound = bind(rows);
    requireRowQuery(bound);
    return bound;
  };
  const { node } = query;
  switch (node.of) {
    case "input":
      requireTypeFitting(input, node.memberType);
      return input;
    case "closureOf":
      return closureOf(bind(node.collection));
    case "membersOf":
      return node.memberFunction.membersOf(bind(node.collection));
    case "rowsOfFunction":
      return new RowQuery(new RowsOfFunction(bind(node.collection), node.name, node.rowSchema), node.rowSchema);
    case "linkRows":
      return linkRows(bind(node.collection));
    case "membersLinkedAt":
      return membersLinkedAt(bindRows(node.rows), node.field);
    case "rowsUnion":
      return uniteQueries(node.rows.map(bind));
    case "rowsOfEachGroup": {
      const { rows, field, object } = node.grouping.node;
      const groupingsReadBeside = [
        ...input.node.groupsRead,
        ...node.membersGiven.node.groupsRead
          .filter((read) => read.node.object.link !== object.link)
          .map((read) => groupingsBound.get(read.node.object.link) ?? read),
      ];
      const grouping = rowsGroupedApartFrom(bindRows(rows), field, groupingsReadBeside);
      const membersGiven = bindQuery(node.membersGiven, input, new Map([...groupingsBound, [object.link, grouping]]));
      return queryLike(membersGiven, new RowsOfEachGroup(grouping, membersGiven));
    }
    case "rowsOfGroup": {
      const grouping = groupingsBound.get(node.grouping.node.object.link);
      return grouping === undefined ? query : rowsKeptBy(new RowsOfGroup(grouping));
    }
    case "rowsTaking":
      return new RowQuery(new RowsTaking(bindRows(node.rows), node.rowSchema, node.taken), node.rowSchema);
    case "rowsJoinedAt":
      return rowsJoinedAt(bindRows(node.left), node.field, bind(node.right));
    case "rowsJoinedAtLinksOf":
      return rowsJoinedAtLinksOf(bindRows(node.left), node.field);
    case "rowsJoinedAtClosureOf":
      return rowsJoinedAtClosureOf(bindRows(node.left), node.field);
    case "rowsJoinedWhere":
      return rowsJoinedWhere(bindRows(node.left), bindRows(node.right), node.same);
    case "rowsLeftJoinedWhere":
      return rowsLeftJoinedWhere(bindRows(node.left), bindRows(node.right), node.same);
    case "rowsOrderedBy":
      return new RowQuery(new RowsOrderedBy(bindRows(node.rows), node.by), orderedRowSchema());
    case "rowsUnnestedAt":
      return new RowQuery(new RowsUnnestedAt(bindRows(node.rows), node.field), unnestedRowSchema());
    case "rowsWhere":
      return rowsKeptBy(new RowsWhere(bindRows(node.rows), node.field, node.value));
    case "rowsWithin":
      return rowsWithin(bindRows(node.rows), node.field, node.start, node.end);
    case "rowsAtMost":
      return rowsAtMost(bindRows(node.rows), node.field, node.boundField);
    case "rowsLacking":
      return rowsLacking(bindRows(node.rows), node.field);
  }
}

export const queryBoundTo = <C extends Query>(query: C, input: Query): ClassOf<C> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the query is declared as it was, of members that fit each type it reads its input as, so it is of its class or a narrower one.
  bindQuery(query, input, new Map()) as ClassOf<C>;
