import type { RowQuery } from "@estoc/query";
import { statements } from "@estoc/record";
import { outboundSchema } from "./schema.ts";

export const recordedOutbounds: RowQuery<typeof outboundSchema> = statements.rowsOf(outboundSchema);
