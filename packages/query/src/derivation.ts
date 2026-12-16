import type { Blob, DataObject, ValueMap } from "@estoc/object";
import type { Blobs } from "./collection.ts";
import type { Grouping } from "./groups.ts";
import { blobsOfDeclaration, type LinkedValue } from "./linked-values.ts";

export const distinctGroupingsOf = (groupings: readonly Grouping[]): Grouping[] => [
  ...new Map(groupings.map((grouping) => [grouping.query.object.link, grouping])).values(),
];

export const groupsReadByAny = (dependencies: readonly (Blobs | Grouping)[]): Grouping[] =>
  distinctGroupingsOf(dependencies.flatMap((dependency) => dependency.query.groupsRead));

/**
 * - why: a protected member, and the class of each kind exported as a type alone from the package, so the
 *   compiler takes no object written out for a derivation.
 * - why: made of the collections, groupings, functions and objects it is declared of and of its other fields,
 *   and its object is written of those as it is made, so a derivation holds what its object tells alone. The
 *   class of each kind holds each field that the object names, and a queryable reads them without checking them
 *   again.
 * - must: a kind writes its object once its other fields are set, and gives among `linkedValues` each value
 *   that the data of its object links to, and hands over as `dependencies` each collection whose rows it
 *   reads and each grouping that it reads a group of.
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
