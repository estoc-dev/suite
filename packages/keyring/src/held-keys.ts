import { recordedStatements } from "@estoc/collection";
import { secretKeySchema } from "@estoc/identity";
import { link, schema } from "@estoc/schema";

const heldKeySchema = schema("Held Key", { key: link(), secretKey: link() });

export const heldKeys = recordedStatements
  .rowsOf(secretKeySchema)
  .rowsTaking(heldKeySchema)
  .field("key", "key")
  .link("secretKey")
  .rows();
