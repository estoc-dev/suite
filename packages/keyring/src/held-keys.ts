import { secretKeySchema } from "@estoc/identity";
import { roots } from "@estoc/query";
import { link, schema } from "@estoc/schema";

const heldKeySchema = schema("Held Key", { key: link(), secretKey: link() });

/**
 * must: a store that records a Secret Key holds its Secret as a blob like any other, so give the store,
 * a reading of it or the file it is kept in only to code trusted with the bytes of every key.
 */
export const heldKeys = roots
  .rowsOf(secretKeySchema)
  .rowsTaking(heldKeySchema, (taking) => [taking.field("key", "key"), taking.link("secretKey")]);
