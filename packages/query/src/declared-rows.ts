import type { Bytes, LinkValue, TypedObject, ValueMap } from "@estoc/object";
import type { Blobs, Rows } from "./collection.ts";
import type { RowsOfGroup } from "./groups.ts";
import { blobsOfDeclaration, type LinkedValue } from "./linked-objects.ts";
import type { Members } from "./members.ts";
import type { RowsOrderedBy } from "./ordering.ts";

export const distinctGroupsOf = (groups: readonly RowsOfGroup[]): RowsOfGroup[] => [
  ...new Map(groups.map((group) => [group.object.link, group])).values(),
];

/**
 * - why: a protected member, and the class of each kind exported as a type alone, so the compiler takes no
 *   object written out for rows declared.
 * - why: made of the collections, functions and objects they are declared of and of their other fields, and
 *   their object is written of those as they are made, so rows hold what their object tells alone. The
 *   class of each kind holds each field that the object names, and a queryable reads them without checking
 *   them again.
 * - must: a kind writes its object once its other fields are set, and gives among `linkedValues` each
 *   value its object links to, and among `collectionDependencies` each collection whose rows it reads.
 */
export abstract class DeclaredRows<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly members: Members;
  abstract readonly object: TypedObject<D>;
  protected abstract get linkedValues(): readonly LinkedValue[];
  abstract get collectionDependencies(): readonly Blobs[];

  get groupsRead(): readonly RowsOfGroup[] {
    return distinctGroupsOf(this.collectionDependencies.flatMap((collection) => collection.expression.groupsRead));
  }

  get blobs(): Bytes<unknown>[] {
    return blobsOfDeclaration(this.object, this.linkedValues);
  }

  abstract rowsLinkedAt(field: string): Blobs | undefined;

  get rowsKeptOf(): Blobs | undefined {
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

export abstract class KeptRows<
  D extends ValueMap & { readonly rows: LinkValue<unknown> },
  F extends ValueMap,
> extends DeclaredRows<D> {
  readonly rows: Rows<F>;
  readonly members: Members;

  constructor(rows: Rows<F>) {
    super();
    this.rows = rows;
    this.members = rows.expression.members;
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.expression];
  }

  get collectionDependencies(): readonly Blobs[] {
    return [this.rows];
  }

  rowsLinkedAt(field: string): Blobs | undefined {
    return this.rows.expression.rowsLinkedAt(field);
  }

  override get rowsKeptOf(): Rows<F> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.expression.ordering;
  }
}
