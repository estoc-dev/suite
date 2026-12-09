import { recordedStatements } from "@estoc/collection";
import type { EncodedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { openedMailboxSchema } from "./schemas.ts";

const openedMailboxRowSchema = schema("Opened mailbox row", {
  transport: link<EncodedObject>(),
  acknowledgement: link(),
});

export const openedMailboxes = recordedStatements
  .rowsOf(openedMailboxSchema)
  .rowsTaking(openedMailboxRowSchema)
  .field("transport", "transport")
  .field("acknowledgement", "acknowledgement")
  .rows();
