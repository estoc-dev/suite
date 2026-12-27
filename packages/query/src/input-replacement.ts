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

type NewGroupingByOldLink = ReadonlyMap<Link<unknown>, Grouping>;

/**
 * - why: the rows of a group are read of the new grouping only within what is given of each group of it. Elsewhere
 *   they stay as they are, as what gives the rows of each group there is declared outside the query whose input is
 *   replaced, and reads the input that is left.
 * - why: a new grouping is kept apart from each other grouping that a group is read of within what is given of
 *   each of its groups, by the query or by `input`. Those were told apart by their links, and with the input
 *   replaced they may be of the same rows, where the rows of a group told by one link would all be read of the
 *   inner grouping.
 */
function replaceInputWithin(query: Query, input: Query, newGroupingByOldLink: NewGroupingByOldLink): Query {
  const replace = (each: Query): Query => replaceInputWithin(each, input, newGroupingByOldLink);
  const replaceInRows = (rows: RowQuery<SchemaObject>): RowQuery<SchemaObject> => {
    const replaced = replace(rows);
    requireRowQuery(replaced);
    return replaced;
  };
  const { node } = query;
  switch (node.of) {
    case "input":
      requireTypeFitting(input, node.memberType);
      return input;
    case "closureOf":
      return closureOf(replace(node.collection));
    case "membersOf":
      return node.memberFunction.membersOf(replace(node.collection));
    case "rowsOfFunction":
      return new RowQuery(new RowsOfFunction(replace(node.collection), node.name, node.rowSchema), node.rowSchema);
    case "linkRows":
      return linkRows(replace(node.collection));
    case "membersLinkedAt":
      return membersLinkedAt(replaceInRows(node.rows), node.field);
    case "rowsUnion":
      return uniteQueries(node.rows.map(replace));
    case "rowsOfEachGroup": {
      const { rows, field, object } = node.grouping.node;
      const groupingsReadBeside = [
        ...input.node.groupsRead,
        ...node.membersGiven.node.groupsRead
          .filter((read) => read.node.object.link !== object.link)
          .map((read) => newGroupingByOldLink.get(read.node.object.link) ?? read),
      ];
      const grouping = rowsGroupedApartFrom(replaceInRows(rows), field, groupingsReadBeside);
      const membersGiven = replaceInputWithin(
        node.membersGiven,
        input,
        new Map([...newGroupingByOldLink, [object.link, grouping]]),
      );
      return queryLike(membersGiven, new RowsOfEachGroup(grouping, membersGiven));
    }
    case "rowsOfGroup": {
      const grouping = newGroupingByOldLink.get(node.grouping.node.object.link);
      return grouping === undefined ? query : rowsKeptBy(new RowsOfGroup(grouping));
    }
    case "rowsTaking":
      return new RowQuery(new RowsTaking(replaceInRows(node.rows), node.rowSchema, node.taken), node.rowSchema);
    case "rowsJoinedAt":
      return rowsJoinedAt(replaceInRows(node.left), node.field, replace(node.right));
    case "rowsJoinedAtLinksOf":
      return rowsJoinedAtLinksOf(replaceInRows(node.left), node.field);
    case "rowsJoinedAtClosureOf":
      return rowsJoinedAtClosureOf(replaceInRows(node.left), node.field);
    case "rowsJoinedWhere":
      return rowsJoinedWhere(replaceInRows(node.left), replaceInRows(node.right), node.same);
    case "rowsLeftJoinedWhere":
      return rowsLeftJoinedWhere(replaceInRows(node.left), replaceInRows(node.right), node.same);
    case "rowsOrderedBy":
      return new RowQuery(new RowsOrderedBy(replaceInRows(node.rows), node.by), orderedRowSchema());
    case "rowsUnnestedAt":
      return new RowQuery(new RowsUnnestedAt(replaceInRows(node.rows), node.field), unnestedRowSchema());
    case "rowsWhere":
      return rowsKeptBy(new RowsWhere(replaceInRows(node.rows), node.field, node.value));
    case "rowsWithin":
      return rowsWithin(replaceInRows(node.rows), node.field, node.start, node.end);
    case "rowsAtMost":
      return rowsAtMost(replaceInRows(node.rows), node.field, node.boundField);
    case "rowsLacking":
      return rowsLacking(replaceInRows(node.rows), node.field);
  }
}

export const replaceInput = <C extends Query>(query: C, input: Query): ClassOf<C> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the query is declared as it was, of members that fit each type it reads its input as, so it is of its class or a narrower one.
  replaceInputWithin(query, input, new Map()) as ClassOf<C>;
