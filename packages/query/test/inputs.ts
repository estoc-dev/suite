import type { Closed, Collection } from "@estoc/collection";
import type { Blob } from "@estoc/object";
import type { QueryInput } from "../src/index.ts";

export const inputTellingNoArrival = (collection: Closed<Collection<Blob>>): QueryInput => ({
  scope: collection.scope,
  readName: () => collection.readName(),
  get: (link) => collection.get(link),
  readRoots: () => collection.readRoots(),
  readBlobs: () => collection.readBlobs(),
  readArrivals: async () => new Map(),
});
