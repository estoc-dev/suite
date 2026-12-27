import { type Closed, Collection } from "@estoc/collection";
import { type Blob, Closure, type DataObject, encodeObject, Reference } from "@estoc/object";
import type { Snapshot, Store } from "@estoc/store";
import { committedRootSchema } from "./blob-rows.ts";
import { Bound } from "./bound.ts";
import { committedRoots } from "./held-queries.ts";
import { requireInputFitting } from "./input.ts";
import { MemberReads } from "./member-reads.ts";
import { FunctionTable } from "./named-function.ts";
import type { InputReads, Queryable } from "./queryable.ts";

async function readCommittedRoots(snapshot: Snapshot): Promise<Collection<DataObject<typeof committedRootSchema>>> {
  const rows: DataObject<typeof committedRootSchema>[] = [];
  for (const { link, revision } of await snapshot.readRoots()) {
    // why: the closure of a root is read of the snapshot before a row is made of it, as the scope of a row gives the
    // schema of the rows as well, and would give it for a link whose blob the store has lost.
    const closure = await Closure.readFrom(await snapshot.readObject(link));
    rows.push(encodeObject(committedRootSchema, { root: Reference.fromBlob(closure.root), revision }));
  }
  return new Collection(rows);
}

/**
 * why: reads the roots of a snapshot as the input of each query and keeps nothing between two reads, so what it
 * gives is told of those roots and of the query alone.
 */
export class MemberQueryable implements Queryable {
  readonly store: Store;
  readonly #functions: FunctionTable;

  constructor(store: Store, functions: FunctionTable = new FunctionTable([])) {
    this.store = store;
    this.#functions = functions;
  }

  readsAt(snapshot: Snapshot): InputReads {
    if (!snapshot.isOf(this.store))
      throw new Error("the snapshot is of another store than the one this queryable reads");
    // why: the input is a closed collection of these rows, and not the snapshot, which gives for a link the blobs that
    // the store holds at its revision. The rows and their schema are made here, and the store may hold none of them.
    const reads = this.readsOf(
      new Bound(committedRoots, {
        readRoots: () => readCommittedRoots(snapshot),
        readRootCount: async () => (await readCommittedRoots(snapshot)).size,
      }),
    );
    return {
      bind: (query) => {
        requireInputFitting(query, committedRoots);
        return reads.bind(query);
      },
    };
  }

  readsOf(input: Closed<Collection<Blob>>): InputReads {
    return new MemberReads(input, this.#functions);
  }
}
