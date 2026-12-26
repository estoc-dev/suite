import type { Rows } from "@estoc/query";
import { statements } from "@estoc/record";
import { outboundSchema } from "./schema.ts";

export const recordedOutbounds: Rows<typeof outboundSchema> = statements.rowsOf(outboundSchema);
