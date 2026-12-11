import { type Rows, recordedStatements } from "@estoc/query";
import { type OutboundData, outboundSchema } from "./schema.ts";

export const recordedOutbounds: Rows<OutboundData> = recordedStatements.rowsOf(outboundSchema);
