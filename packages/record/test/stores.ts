import { type BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { RecordStore } from "../src/index.ts";

const wrappedStores = new WeakMap<RecordStore, SqliteStore>();

export function newRecordStore(backend: BlobsBackend): RecordStore {
  const wrappedStore = new Store(backend);
  const store = new RecordStore(wrappedStore);
  wrappedStores.set(store, wrappedStore);
  return store;
}

/**
 * why: a test of what is read of blobs that no statement reads puts them in the wrapped store itself. Given to
 * the RecordStore, each would come in as a statement, or under one that the test would then read as well.
 */
export function wrappedStoreOf(store: RecordStore): SqliteStore {
  const wrappedStore = wrappedStores.get(store);
  if (wrappedStore === undefined) throw new Error("the store was not made by newRecordStore");
  return wrappedStore;
}
