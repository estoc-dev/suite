import type {
  RowsExpression,
  RowsLeftJoinedWhere,
  RowsOfEachGroup,
  RowsOfGroup,
  RowsOfSchema,
  RowsUnion,
} from "@estoc/query";

/**
 * why: rows of a schema at the links that rows hold are those the expression tells there, where it tells
 * rows of that schema, so their fields are read beside each link. The table of a schema holds the objects
 * of blobs alone.
 */
function rowsBesideLinksOf({ links, rowSchema }: RowsOfSchema): RowsExpression | undefined {
  const rowsLinked = links.rowsLinkedAt("link");
  return rowsLinked?.rowSchema.link === rowSchema.link ? rowsLinked : undefined;
}

export const readsFieldsBesideLinks = (expression: RowsOfSchema): boolean =>
  rowsBesideLinksOf(expression) !== undefined;

function isHeldInBlobs(expression: RowsExpression): boolean {
  if (expression.rowsKeptOf !== undefined) return isHeldInBlobs(expression.rowsKeptOf);
  switch (expression.of) {
    case "rowsOf": {
      const rowsRead = rowsBesideLinksOf(expression);
      return rowsRead === undefined || isHeldInBlobs(rowsRead);
    }
    case "rowsOfEachGroup":
      return isHeldInBlobs(expression.rows);
    case "rowsUnion":
      return expression.rows.every(isHeldInBlobs);
    default:
      return false;
  }
}

/**
 * why: a link that rows hold is read as one of a blob where the expression tells rows held in blobs there,
 * or where it was read of an object or given by a function. Any other may be the link of a row given of
 * others, whose fields a statement holds beside the links the expression tells alone.
 */
function linksToBlobsAt(rows: RowsExpression, field: string): boolean {
  const rowsLinked = rows.rowsLinkedAt(field);
  if (rowsLinked !== undefined) return isHeldInBlobs(rowsLinked);
  if (rows.rowsKeptOf !== undefined) return linksToBlobsAt(rows.rowsKeptOf, field);
  switch (rows.of) {
    case "rowsOf": {
      const rowsRead = rowsBesideLinksOf(rows);
      return rowsRead === undefined || linksToBlobsAt(rowsRead, field);
    }
    case "heldBlobs":
    case "placedBlobs":
    case "rowsOfFunction":
    case "rowsOfObjects":
      return true;
    case "rowsJoinedAtLinksOf":
    case "rowsJoinedAtClosureOf":
      return field === "right";
    case "rowsTaking": {
      const takenField = rows.taken.find(({ object }) => object.data.rowField === field);
      if (takenField?.of === "field") return linksToBlobsAt(rows.rows, takenField.object.data.name);
      if (takenField?.of !== "fieldAt") return false;
      const rowsRead = rows.rows.rowsLinkedAt(takenField.object.data.link);
      return rowsRead !== undefined && linksToBlobsAt(rowsRead, takenField.object.data.name);
    }
    case "rowsUnion":
      return rows.rows.every((each) => linksToBlobsAt(each, field));
    case "rowsUnnestedAt":
      return field === "item" && linksToBlobsAt(rows.rows, rows.object.data.field);
    case "rowsOfEachGroup":
      return linksToBlobsAt(rows.rows, field);
    default:
      return false;
  }
}

/**
 * why: a statement tells the rows of every group at once, each beside the key of its group, so what
 * reads the rows of a group carries that key up to where the rows given of each group are put together.
 */
export function groupsReadBy(expression: RowsExpression): readonly RowsOfGroup[] {
  const groups = new Map(expression.rowsRead.flatMap(groupsReadBy).map((group) => [group.object.link, group]));
  if (expression.of === "rowsOfGroup") groups.set(expression.object.link, expression);
  if (expression.of === "rowsOfEachGroup") groups.delete(expression.group.object.link);
  return [...groups.values()];
}

export const isGroupAmong = (groups: readonly RowsOfGroup[], group: RowsOfGroup): boolean =>
  groups.some(({ object }) => object.link === group.object.link);

function requireLinksToldAt(rows: RowsExpression, field: string, reading: string): void {
  if (rows.rowsLinkedAt(field) === undefined && !linksToBlobsAt(rows, field))
    throw new Error(
      `${reading} what rows of ${rows.rowSchema.title} link to under ${field}, and nothing tells whether those are blobs or rows given of others, so tables do not read them`,
    );
}

/**
 * why: a function is run of a blob, and the links that rows are joined at and the schemas that blobs name
 * are kept of the blobs alone, so none of them reaches a row given of others, which no blob holds.
 */
function requireBlobsLinkedAt(rows: RowsExpression, field: string, reading: string): void {
  requireLinksToldAt(rows, field, reading);
  const rowsLinked = rows.rowsLinkedAt(field);
  if (rowsLinked !== undefined && !isHeldInBlobs(rowsLinked))
    throw new Error(
      `${reading} the blobs that rows of ${rows.rowSchema.title} link to under ${field}, which are rows of ${rowsLinked.rowSchema.title} that no blob holds, and tables do not read those`,
    );
}

const readsEachOf = (rows: RowsExpression, groups: readonly RowsOfGroup[]): boolean => {
  const groupsRead = groupsReadBy(rows);
  return groups.every((group) => isGroupAmong(groupsRead, group));
};

/** why: rows that read no group are the same in each, and a statement has them beside the key of none. */
function requireOneGroupingIn(union: RowsUnion): void {
  if (!union.rows.every((rows) => readsEachOf(rows, groupsReadBy(union))))
    throw new Error(
      `a union of ${union.rowSchema.title} puts rows of a group together with rows that read none of it, which tables do not read`,
    );
}

function requireGroupRead({ group, rows, rowSchema }: RowsOfEachGroup): void {
  if (!readsEachOf(rows, [group]))
    throw new Error(
      `rows of ${rowSchema.title} are given of each group of ${group.rowSchema.title} and read none of it, which tables do not read`,
    );
}

/**
 * why: a statement tells the rows of a group within a group beside the keys of both, and leaves out the key
 * of the outer one where its groups are put together. Rows that still read the inner group there would be
 * told beside its key alone, which groups within different outer ones hold alike.
 */
function requireNoGroupWithinStillRead({ group, rows, rowSchema }: RowsOfEachGroup): void {
  if (groupsReadBy(rows).some((groupRead) => isGroupAmong(groupsReadBy(groupRead.rows), group)))
    throw new Error(
      `rows of ${rowSchema.title} are given of each group of ${group.rowSchema.title} and read a group within it of which rows are given elsewhere, which tables do not read`,
    );
}

/**
 * why: a row on the left that reads none of a group is the same in each, and a statement has it once
 * beside the key of none. So a statement cannot tell in which groups no row holds the same as it.
 */
function requireGroupsOfRightReadOnLeft({ left, right, rowSchema }: RowsLeftJoinedWhere): void {
  if (!readsEachOf(left, groupsReadBy(right)))
    throw new Error(
      `rows of ${rowSchema.title} are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those`,
    );
}

function requireStatementOf(expression: RowsExpression): void {
  switch (expression.of) {
    case "rowsOf":
      requireLinksToldAt(expression.links, "link", `rows of ${expression.rowSchema.title} are read of`);
      break;
    case "rowsOfFunction":
    case "rowsOfObjects":
      requireBlobsLinkedAt(expression.links, "link", `rows of ${expression.rowSchema.title} are given of`);
      break;
    case "rowsOfEachGroup":
      requireGroupRead(expression);
      requireNoGroupWithinStillRead(expression);
      break;
    case "rowsUnion":
      requireOneGroupingIn(expression);
      break;
    case "rowsJoinedAtLinksOf":
      requireBlobsLinkedAt(expression.left, expression.object.data.field, "rows are joined at the links of");
      break;
    case "rowsJoinedAtClosureOf":
      requireBlobsLinkedAt(expression.left, expression.object.data.field, "rows are joined at the closure of");
      break;
    case "rowsLeftJoinedWhere":
      requireGroupsOfRightReadOnLeft(expression);
      break;
  }
}

function requireStatementOfEach(expression: RowsExpression): void {
  requireStatementOf(expression);
  for (const rows of expression.rowsRead) requireStatementOfEach(rows);
}

function requireEachGroupAtHand(expression: RowsExpression): void {
  for (const { rowSchema } of groupsReadBy(expression))
    throw new Error(`the rows of a group of ${rowSchema.title} are read outside what is given of each group`);
}

export function requireReadOfTables(expression: RowsExpression): void {
  requireEachGroupAtHand(expression);
  requireStatementOfEach(expression);
}
