import { type Blob, encodeObject } from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import type { Store } from "../src/index.ts";

const holderSchema = schema("Holder", { held: array(link()) });

export const holdUnderRoot = (store: Store, ...held: readonly Blob[]): Promise<number> =>
  store.commit({ roots: [encodeObject(holderSchema, { held })] });
