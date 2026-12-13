import type { Bytes, TypedObject, ValueMap } from "@estoc/object";
import type { RowsExpression } from "./expression.ts";
import type { RowsOfGroup } from "./groups.ts";
import type { LinkedObjects } from "./linked-objects.ts";
import type { Members } from "./members.ts";
import type { RowsOrderedBy } from "./ordering.ts";

export const distinctGroupsOf = (groups: readonly RowsOfGroup[]): RowsOfGroup[] => [
  ...new Map(groups.map((group) => [group.object.link, group])).values(),
];

/**
 * - why: a private field, and the class of each kind exported as a type alone, so the compiler takes no
 *   object written out for rows declared.
 * - why: made of the rows, functions and objects they are declared of and of their other fields, and their
 *   object is written of those, so rows hold what their object tells alone. The class of each kind holds
 *   each field that the object names to the rows it links to, and a queryable reads them without checking
 *   them again.
 */
export abstract class DeclaredRows<D extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly members: Members;
  readonly object: TypedObject<D>;
  readonly rowsRead: readonly RowsExpression[];
  readonly #groupsRead: readonly RowsOfGroup[];
  readonly #linkedObjects: LinkedObjects;

  constructor(object: TypedObject<D>, linked: LinkedObjects) {
    this.object = object;
    this.#linkedObjects = linked;
    this.rowsRead = linked.rowsLinkedBy(object);
    this.#groupsRead = distinctGroupsOf(this.rowsRead.flatMap((rows) => rows.groupsRead));
  }

  get groupsRead(): readonly RowsOfGroup[] {
    return this.#groupsRead;
  }

  get blobs(): Bytes<unknown>[] {
    return this.#linkedObjects.blobsWith(this.object);
  }

  abstract rowsLinkedAt(field: string): RowsExpression | undefined;

  get rowsKeptOf(): RowsExpression | undefined {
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
