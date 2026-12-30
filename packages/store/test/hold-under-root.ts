import { type Blob, encodeObject } from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import type { Store } from "../src/index.ts";

const holderSchema = schema("Holder", { attachments: array(link()) });

export const holdUnderRoot = (store: Store, ...attachments: readonly Blob[]): Promise<void> =>
  store.commit({ roots: [encodeObject(holderSchema, { attachments })], at: 0 });
