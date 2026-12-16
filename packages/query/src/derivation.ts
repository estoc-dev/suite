import type { Blob, DataObject, ValueMap } from "@estoc/object";
import type { Blobs } from "./collection.ts";
import type { Grouping } from "./groups.ts";
import { blobsOfDeclaration, type LinkedValue } from "./linked-values.ts";

export function groupsReadByAny(dependencies: readonly (Blobs | Grouping)[]): Grouping[] {
  const groupings = dependencies.flatMap((dependency) => dependency.query.groupsRead);
  return [...new Map(groupings.map((grouping) => [grouping.query.object.link, grouping])).values()];
}

/**
 * - why: a protected member, and the class of each kind exported as a type alone from the package, so the
 *   compiler takes no object written out for a derivation.
 * - must: a kind writes its object of the same values that it holds in its fields, as a queryable reads the
 *   fields and goes by the link of the object. It gives among `linkedValues` each value that the object links
 *   to, and among `dependencies` each collection whose rows it reads and each grouping that it reads a group of.
 */
export abstract class Derivation<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly object: DataObject<D>;
  protected abstract get linkedValues(): readonly LinkedValue[];
  readonly dependencies: readonly (Blobs | Grouping)[];
  readonly groupsRead: readonly Grouping[];

  constructor(
    dependencies: readonly (Blobs | Grouping)[],
    groupsRead: readonly Grouping[] = groupsReadByAny(dependencies),
  ) {
    this.dependencies = dependencies;
    this.groupsRead = groupsRead;
  }

  get blobs(): Blob<unknown>[] {
    return blobsOfDeclaration(this.object, this.linkedValues);
  }
}
