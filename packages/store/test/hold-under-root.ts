import { type Blob, encodeObject } from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import type { Store } from "../src/index.ts";

const holderSchema = schema("Holder", { attachments: array(link()) });

export const holdUnderRoot = (store: Store, ...attachments: readonly Blob[]): Promise<number> =>
  store.commit({ roots: [encodeObject(holderSchema, { attachments })] });
