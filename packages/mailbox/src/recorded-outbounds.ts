import { recordedStatements, type UniformCollection } from "@estoc/store";
import { type OutboundData, outboundSchema } from "./schema.ts";

export const recordedOutbounds: UniformCollection<OutboundData> = recordedStatements.rowsOf(outboundSchema);
