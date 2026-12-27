import type { SchemaObject } from "@estoc/object";
import { DefinitionNode } from "./definition-node.ts";
import type { Grouping } from "./groups.ts";
import type { MemberType } from "./member-type.ts";
import type { RowsOrderedBy } from "./ordering.ts";
import type { Query, RowQuery } from "./queries.ts";

export abstract class CollectionNode<O extends SchemaObject = SchemaObject> extends DefinitionNode<O> {
  abstract readonly memberType: MemberType;

  /**
   * why: tells the query that the rows were made of a step before, whose members they link to under `field`,
   * so a table finds there the fields it may hold beside the link, while `memberType` tells what each link leads
   * to, link after link, and of no query.
   */
  abstract collectionLinkedAt(field: string): Query | undefined;

  get rowsKeptOf(): RowQuery<SchemaObject> | undefined {
    return undefined;
  }

  /**
   * why: told by the kind of the rows and not by the rows `row` links to, as the rows unnested of an array
   * link to a row under `row` and hold an index, which is the place of an item in that array alone.
   */
  get ordering(): RowsOrderedBy | undefined {
    return undefined;
  }
}

export abstract class KeptRows<O extends SchemaObject, S extends SchemaObject> extends CollectionNode<O> {
  readonly rows: RowQuery<S>;
  readonly memberType: MemberType;

  constructor(
    rows: RowQuery<S>,
    dependencies: readonly (Query | Grouping)[] = [rows],
    groupsRead?: readonly Grouping[],
  ) {
    super(dependencies, groupsRead);
    this.rows = rows;
    this.memberType = rows.node.memberType;
  }

  collectionLinkedAt(field: string): Query | undefined {
    return this.rows.node.collectionLinkedAt(field);
  }

  override get rowsKeptOf(): RowQuery<S> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.node.ordering;
  }
}
