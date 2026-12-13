import { encodeObject, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema } from "@estoc/schema";
import { type Blobs, type ClassOf, collectionAlike, membersTold, type Rows } from "./collection.ts";
import { DeclaredRows } from "./declared-rows.ts";
import { type RowsOfGroup, rowsOfGroup } from "./kept-rows.ts";
import { kindOf, LinkedObjects, linkTo, linkToCollection } from "./linked-objects.ts";

const rowsOfEachGroupKind = schema("Rows Of Each Group", { group: link(), rows: link() });

class RowsOfEachGroup<C extends Blobs = Blobs> extends DeclaredRows<DataOf<typeof rowsOfEachGroupKind>> {
  readonly of = "rowsOfEachGroup";
  readonly group: RowsOfGroup;
  readonly rows: C;
  readonly given: ClassOf<C>;

  constructor(group: RowsOfGroup, rows: C) {
    super(
      encodeObject(rowsOfEachGroupKind, { group: linkTo(group.object), rows: linkToCollection(rows) }),
      new LinkedObjects([group.given, rows]),
    );
    this.group = group;
    this.rows = rows;
    this.given = collectionAlike(rows, this);
  }

  override get groupsRead(): readonly RowsOfGroup[] {
    return super.groupsRead.filter(({ object }) => object.link !== this.group.object.link);
  }

  rowsLinkedAt(_field: string): undefined {
    return undefined;
  }
}

export type { RowsOfEachGroup };

export const kindsOfGroupRows = {
  rowsOfEachGroup: kindOf(rowsOfEachGroupKind, ({ data }, linked) => {
    const group = linked.collectionAt(data.group);
    if (group.expression.of !== "rowsOfGroup")
      throw new Error(
        `rows are given of each group, and ${membersTold(group)} that are those of no group are told for it`,
      );
    return new RowsOfEachGroup(group.expression, linked.collectionAt(data.rows));
  }),
};

export class GroupedRows<F extends ValueMap> {
  readonly #rows: Rows<F>;
  readonly #field: string;

  constructor(rows: Rows<F>, field: string) {
    this.#rows = rows;
    this.#field = field;
  }

  /**
   * must: `membersGivenOf` declares what is given of any one group, of the rows it is handed, since it is
   * called once as the rows are declared and for no group in turn.
   */
  rowsOfEachGroup<C extends Blobs>(membersGivenOf: (group: Rows<F>) => C): ClassOf<C> {
    const group = rowsOfGroup(this.#rows, this.#field);
    return new RowsOfEachGroup(group, membersGivenOf(group.given)).given;
  }
}
