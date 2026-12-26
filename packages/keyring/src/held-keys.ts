import { secretKeySchema } from "@estoc/identity";
import { statements } from "@estoc/record";
import { link, schema } from "@estoc/schema";

const heldKeySchema = schema("Held Key", { key: link(), secretKey: link() });

export const heldKeys = statements
  .rowsOf(secretKeySchema)
  .rowsTaking(heldKeySchema, (taking) => [taking.field("key", "key"), taking.link("secretKey")]);
