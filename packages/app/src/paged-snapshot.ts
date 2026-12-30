import type { Caller } from "@estoc/channel";
import { type Blob, DataObject, digestOf, type Link, type SchemaObject, type TaggedObject } from "@estoc/object";
import { type LinkPageData, objectsCall, pageCall, schemasCall, sourcesCall } from "./calls.ts";
import type { List, RowPage } from "./list.ts";

export interface LinkPage {
  readonly start: number;
  readonly linkCount: number;
  readonly links: readonly Link<unknown>[];
}

export interface Page extends Omit<RowPage, "rows"> {
  readonly rows: readonly TaggedObject[];
}

export interface PagedSnapshot {
  readonly name: Link<unknown>;
  page(list: string, start: number, limit?: number): Promise<Page>;
  pageOf<F extends SchemaObject>(list: List<F>, start: number, limit?: number): Promise<RowPage<F>>;
  objectsOf(schema: SchemaObject, start: number, limit: number): Promise<LinkPage>;
  schemas(start: number, limit: number): Promise<LinkPage>;
  sourcesOf(target: Blob, start: number, limit: number): Promise<LinkPage>;
}

const linkPageOf = ({ links, ...rest }: LinkPageData): LinkPage => ({
  ...rest,
  links: links.map(({ link }) => link),
});

export class RemoteSnapshot implements PagedSnapshot {
  readonly name: Link<unknown>;
  readonly #caller: Caller;
  readonly #nameDigest: Uint8Array;

  constructor(caller: Caller, name: Link<unknown>) {
    this.#caller = caller;
    this.name = name;
    this.#nameDigest = digestOf(name);
  }

  async page(list: string, start: number, limit?: number): Promise<Page> {
    const result = await this.#caller.call(pageCall, {
      snapshot: this.#nameDigest,
      list,
      start,
      ...(limit !== undefined && { limit }),
    });
    const { rows, ...rest } = result.data;
    return { ...rest, rows: await Promise.all(rows.map(({ link }) => result.readLinkedObject(link))) };
  }

  async pageOf<F extends SchemaObject>(list: List<F>, start: number, limit?: number): Promise<RowPage<F>> {
    const { rows, ...rest } = await this.page(list.name, start, limit);
    return { ...rest, rows: rows.map((row) => new DataObject(row, list.rowSchema)) };
  }

  async objectsOf(schema: SchemaObject, start: number, limit: number): Promise<LinkPage> {
    const parameters = { snapshot: this.#nameDigest, schema, start, limit };
    return linkPageOf((await this.#caller.call(objectsCall, parameters)).data);
  }

  async schemas(start: number, limit: number): Promise<LinkPage> {
    return linkPageOf((await this.#caller.call(schemasCall, { snapshot: this.#nameDigest, start, limit })).data);
  }

  async sourcesOf(target: Blob, start: number, limit: number): Promise<LinkPage> {
    const parameters = { snapshot: this.#nameDigest, target, start, limit };
    return linkPageOf((await this.#caller.call(sourcesCall, parameters)).data);
  }
}
