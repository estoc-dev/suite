import { type Blob, blobsOf, type DataObject, type SchemaObject } from "@estoc/object";
import type { Blobs } from "./collection.ts";
import type { Grouping } from "./groups.ts";

export function groupsReadByAny(dependencies: readonly (Blobs | Grouping)[]): Grouping[] {
  const groupings = dependencies.flatMap((dependency) => dependency.query.groupsRead);
  return [...new Map(groupings.map((grouping) => [grouping.query.object.link, grouping])).values()];
}

/**
 * - why: a protected member, and the class of each kind exported as a type alone from the package, so the
 *   compiler takes no object written out for a derivation.
 * - must: a kind writes its object of the same values that it holds in its fields, as a queryable reads the
 *   fields and goes by the link of the object. It gives among `dependencies` each collection whose rows it
 *   reads and each grouping that it reads a group of, and among `parameterBlobs` the blobs of each other value
 *   that the data of the object links to.
 */
export abstract class Derivation<O extends SchemaObject = SchemaObject> {
  abstract readonly of: string;
  abstract readonly object: DataObject<O>;
  readonly dependencies: readonly (Blobs | Grouping)[];
  readonly groupsRead: readonly Grouping[];

  constructor(
    dependencies: readonly (Blobs | Grouping)[],
    groupsRead: readonly Grouping[] = groupsReadByAny(dependencies),
  ) {
    this.dependencies = dependencies;
    this.groupsRead = groupsRead;
  }

  protected get parameterBlobs(): readonly Blob[] {
    return [];
  }

  get blobs(): Blob[] {
    const blobsOfDependencies = this.dependencies.flatMap(({ query }) => query.blobs);
    return blobsOf(this.object, [...blobsOfDependencies, ...this.parameterBlobs]);
  }
}
