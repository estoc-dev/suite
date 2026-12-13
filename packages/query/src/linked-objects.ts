import {
  type Bytes,
  blobsOf,
  type EncodedObject,
  type Link,
  LinkValue,
  linksIn,
  type SchemaObject,
} from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import type { RowsExpression } from "./expression.ts";

export const linkTo = ({ link }: { readonly link: Link<unknown> }): LinkValue<unknown> => new LinkValue(link);

type SchemasByName = { readonly [name: string]: SchemaObject };

/**
 * why: what a link leads to is told apart by the schema that the object there names, as a schema holds a
 * field to one type and a string to no choice of values.
 */
export type VariantOf<S extends SchemasByName> = {
  readonly [N in keyof S & string]: { readonly of: N; readonly object: EncodedObject<DataOf<S[N]>> };
}[keyof S & string];

const refusalOf = (link: Link<unknown>, told: string): Error =>
  new Error(`rows are declared with a link to ${link}, which leads to no ${told}`);

function linkedAt<T>(linked: ReadonlyMap<Link<unknown>, T>, link: Link<unknown>, told: string): T {
  const found = linked.get(link);
  if (found === undefined) throw refusalOf(link, told);
  return found;
}

export class LinkedObjects {
  readonly #rows: ReadonlyMap<Link<unknown>, RowsExpression>;
  readonly #objects: ReadonlyMap<Link<unknown>, EncodedObject>;
  readonly #schemas: ReadonlyMap<Link<unknown>, SchemaObject>;

  constructor(
    rows: Iterable<RowsExpression>,
    objects: Iterable<EncodedObject> = [],
    schemas: Iterable<SchemaObject> = [],
  ) {
    this.#rows = new Map(Array.from(rows, (each) => [each.object.link, each]));
    this.#objects = new Map(Array.from(objects, (each) => [each.link, each]));
    this.#schemas = new Map(Array.from(schemas, (each) => [each.link, each]));
  }

  rowsAt({ link }: LinkValue<unknown>): RowsExpression {
    return linkedAt(this.#rows, link, "rows");
  }

  schemaAt({ link }: LinkValue<unknown>): SchemaObject {
    return linkedAt(this.#schemas, link, "schema of rows");
  }

  variantAt<S extends SchemasByName>({ link }: LinkValue<unknown>, schemas: S): VariantOf<S> {
    const object = this.#objects.get(link);
    const of = Object.keys(schemas).find((name) => schemas[name]?.link === object?.schema.link);
    if (object === undefined || of === undefined)
      throw refusalOf(
        link,
        `object of ${Object.values(schemas)
          .map(({ title }) => title)
          .join(", ")}`,
      );
    // why: two schemas of one link are one schema, which the compiler cannot tell.
    return { of, object } as VariantOf<S>;
  }

  objectAt<S extends SchemaObject>(link: LinkValue<unknown>, schema: S): EncodedObject<DataOf<S>> {
    return this.variantAt(link, { schema }).object;
  }

  rowsLinkedBy({ data }: EncodedObject): RowsExpression[] {
    return Array.from(linksIn(data)).flatMap((link) => this.#rows.get(link) ?? []);
  }

  blobsLinkedBy({ data }: EncodedObject): Bytes<unknown>[] {
    return Array.from(linksIn(data)).flatMap<Bytes<unknown>>((link) => {
      const [rows, object] = [this.#rows.get(link), this.#objects.get(link)];
      if (rows !== undefined) return rows.blobs;
      return object === undefined ? linkedAt(this.#schemas, link, "schema of rows").blobs : blobsOf(object);
    });
  }
}
