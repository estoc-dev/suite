import { type Rows, recordedStatements } from "@estoc/query";
import { outboundSchema } from "./schema.ts";

export const recordedOutbounds: Rows<typeof outboundSchema> = recordedStatements.rowsOf(outboundSchema);
