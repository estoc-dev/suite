import { type Rows, roots } from "@estoc/query";
import { outboundSchema } from "./schema.ts";

export const recordedOutbounds: Rows<typeof outboundSchema> = roots.rowsOf(outboundSchema);
