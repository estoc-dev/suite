import type { Bytes, TypedObject, ValueMap } from "@estoc/object";
import type { Blobs } from "./collection.ts";
import type { RowsOfGroup } from "./groups.ts";
import { blobsOfDeclaration, type LinkedValue } from "./linked-values.ts";

export const distinctGroupsOf = (groups: readonly RowsOfGroup[]): RowsOfGroup[] => [
  ...new Map(groups.map((group) => [group.object.link, group])).values(),
];

/**
 * - why: a protected member, and the class of each kind exported as a type alone from the package, so the
 *   compiler takes no object written out for a derivation.
 * - why: made of the collections, functions and objects it is declared of and of its other fields, and its
 *   object is written of those as it is made, so a derivation holds what its object tells alone. The class of
 *   each kind holds each field that the object names, and a queryable reads them without checking them again.
 * - must: a kind writes its object once its other fields are set, and gives among `linkedValues` each value
 *   that the data of its object links to, and among `collectionDependencies` each collection whose rows it
 *   reads.
 */
export abstract class Derivation<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly object: TypedObject<D>;
  protected abstract get linkedValues(): readonly LinkedValue[];
  abstract get collectionDependencies(): readonly Blobs[];

  get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf(this.collectionDependencies.flatMap((collection) => collection.formula.groupsRead));
  }

  get blobs(): Bytes<unknown>[] {
    return blobsOfDeclaration(this.object, this.linkedValues);
  }
}
