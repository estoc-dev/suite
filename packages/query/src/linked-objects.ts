import { type Bytes, type Link, type LinkValue, type SchemaObject, TypedObject, type ValueMap } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { type Blobs, type Rows, requireRows } from "./collection.ts";
import type { MemberFunction } from "./member-functions.ts";

type SchemasByName = { readonly [name: string]: SchemaObject };

/**
 * why: what a link leads to is told apart by the schema that the object there names, as a schema holds a
 * field to one type and a string to no choice of values.
 */
export type VariantOf<S extends SchemasByName> = {
  readonly [N in keyof S & string]: { readonly of: N; readonly object: TypedObject<DataOf<S[N]>> };
}[keyof S & string];

const refusalOf = (link: Link<unknown>, told: string): Error =>
  new Error(`rows are declared with a link to ${link}, which leads to no ${told}`);

function linkedAt<T>(linked: ReadonlyMap<Link<unknown>, T>, link: Link<unknown>, told: string): T {
  const found = linked.get(link);
  if (found === undefined) throw refusalOf(link, told);
  return found;
}

export class LinkedObjects {
  readonly #collections: ReadonlyMap<Link<unknown>, Blobs>;
  readonly #objects: ReadonlyMap<Link<unknown>, TypedObject>;
  readonly #schemas: ReadonlyMap<Link<unknown>, SchemaObject>;
  readonly #functions: ReadonlyMap<Link<unknown>, MemberFunction>;

  constructor(
    collections: Iterable<Blobs>,
    objects: Iterable<TypedObject> = [],
    schemas: Iterable<SchemaObject> = [],
    functions: Iterable<MemberFunction> = [],
  ) {
    this.#collections = new Map(Array.from(collections, (each) => [each.expression.object.link, each]));
    this.#objects = new Map(Array.from(objects, (each) => [each.link, each]));
    this.#schemas = new Map(Array.from(schemas, (each) => [each.link, each]));
    this.#functions = new Map(Array.from(functions, (each) => [each.object.link, each]));
  }

  collectionAt({ link }: LinkValue<unknown>): Blobs {
    return linkedAt(this.#collections, link, "rows");
  }

  rowsAt(link: LinkValue<unknown>): Rows<ValueMap> {
    const collection = this.collectionAt(link);
    requireRows(collection);
    return collection;
  }

  schemaAt({ link }: LinkValue<unknown>): SchemaObject {
    return linkedAt(this.#schemas, link, "schema of rows");
  }

  functionAt({ link }: LinkValue<unknown>): MemberFunction {
    return linkedAt(this.#functions, link, "function");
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

  objectAt<S extends SchemaObject>(link: LinkValue<unknown>, schema: S): TypedObject<DataOf<S>> {
    return this.variantAt(link, { schema }).object;
  }
}

export interface Kind<T> {
  readonly schema: SchemaObject;
  /**
   * why: an object read is decoded by a schema at hand, and a link does not tell which, so a kind tells the
   * schemas of the objects that its links lead to, which declare neither rows nor a function and are no
   * schema of rows.
   */
  readonly schemasLinked: readonly SchemaObject[];
  declaredBy(blob: Bytes<never>, linkedBy: (object: TypedObject) => Promise<LinkedObjects>): Promise<T>;
}

/**
 * why: `declaredOf` makes what is declared of what the links of the object read lead to and of its other
 * fields, as where it is first declared, and so writes the object again. That object is the one read, as an
 * object is read of no bytes but those it is written to.
 */
export function kindOf<D extends ValueMap, T>(
  schema: SchemaObject<D>,
  declaredOf: (object: TypedObject<D>, linked: LinkedObjects) => T,
  schemasLinked: readonly SchemaObject[] = [],
): Kind<T> {
  return {
    schema,
    schemasLinked,
    async declaredBy(blob, linkedBy) {
      const object = new TypedObject(blob, schema);
      return declaredOf(object, await linkedBy(object));
    },
  };
}
