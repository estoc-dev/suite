import type { DataObject, SchemaObject } from "@estoc/object";
import type { Grouping } from "./groups.ts";
import type { Query } from "./queries.ts";

export function groupsReadByAny(dependencies: readonly (Query | Grouping)[]): Grouping[] {
  const groupings = dependencies.flatMap((dependency) => dependency.node.groupsRead);
  return [...new Map(groupings.map((grouping) => [grouping.node.object.link, grouping])).values()];
}

/**
 * - must: a kind writes its object of the same values that it holds in its fields, as a queryable reads the
 *   fields and goes by the link of the object.
 * - must: a kind gives among `dependencies` each query whose members it reads and each grouping that it reads a
 *   group of.
 */
export abstract class DefinitionNode<O extends SchemaObject = SchemaObject> {
  abstract readonly of: string;
  abstract readonly object: DataObject<O>;
  readonly dependencies: readonly (Query | Grouping)[];
  readonly groupsRead: readonly Grouping[];

  constructor(
    dependencies: readonly (Query | Grouping)[],
    groupsRead: readonly Grouping[] = groupsReadByAny(dependencies),
  ) {
    this.dependencies = dependencies;
    this.groupsRead = groupsRead;
  }
}
