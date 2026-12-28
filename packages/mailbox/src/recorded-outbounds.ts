import { type RowQuery, roots } from "@estoc/query";
import { outboundSchema } from "./schema.ts";

export const recordedOutbounds: RowQuery<typeof outboundSchema> = roots.rowsOf(outboundSchema);
