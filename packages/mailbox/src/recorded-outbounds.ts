import { recordedStatements, type UniformCollection } from "@estoc/collection";
import { type OutboundData, outboundSchema } from "./schema.ts";

export const recordedOutbounds: UniformCollection<OutboundData> = recordedStatements.rowsOf(outboundSchema);
