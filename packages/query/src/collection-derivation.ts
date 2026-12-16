import type { ValueMap } from "@estoc/object";
import type { Blobs, Rows } from "./collection.ts";
import { Derivation } from "./derivation.ts";
import type { Grouping } from "./groups.ts";
import type { LinkedValue } from "./linked-values.ts";
import type { RowsOrderedBy } from "./ordering.ts";

export abstract class CollectionDerivation<D extends ValueMap = ValueMap> extends Derivation<D> {
  abstract collectionLinkedAt(field: string): Blobs | undefined;

  get rowsKeptOf(): Rows<ValueMap> | undefined {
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

export abstract class KeptRows<D extends ValueMap, F extends ValueMap> extends CollectionDerivation<D> {
  readonly rows: Rows<F>;

  constructor(rows: Rows<F>, dependencies: readonly (Blobs | Grouping)[] = [rows], groupsRead?: readonly Grouping[]) {
    super(dependencies, groupsRead);
    this.rows = rows;
  }

  protected get linkedValues(): readonly LinkedValue[] {
    return [this.rows.query];
  }

  collectionLinkedAt(field: string): Blobs | undefined {
    return this.rows.query.collectionLinkedAt(field);
  }

  override get rowsKeptOf(): Rows<F> {
    return this.rows;
  }

  override get ordering(): RowsOrderedBy | undefined {
    return this.rows.query.ordering;
  }
}
