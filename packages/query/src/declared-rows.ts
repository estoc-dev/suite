import type { SchemaObject, ValueMap } from "@estoc/object";
import type { RowsExpression } from "./expression.ts";
import type { RowsOrderedBy } from "./ordering.ts";

/**
 * why: a private field, and the class of each kind exported as a type alone, so the compiler takes no
 * object written out for rows declared, and another module makes them by the function beside the class,
 * which holds each field named to the rows read. A queryable reads them without checking them again.
 */
export abstract class DeclaredRows<F extends ValueMap = ValueMap> {
  abstract readonly of: string;
  abstract readonly rowSchema: SchemaObject<F>;
  readonly #rowsRead: readonly RowsExpression[];

  constructor(rowsRead: readonly RowsExpression[]) {
    this.#rowsRead = rowsRead;
  }

  get rowsRead(): readonly RowsExpression[] {
    return this.#rowsRead;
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
