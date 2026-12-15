import type { DataObject } from "@estoc/object";
import { recordedStatements } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { openedMailboxSchema } from "./schemas.ts";

const openedMailboxRowSchema = schema("Opened mailbox row", {
  transport: link<DataObject>(),
  acknowledgement: link(),
});

export const openedMailboxes = recordedStatements
  .rowsOf(openedMailboxSchema)
  .rowsTaking(openedMailboxRowSchema, (taking) => [
    taking.field("transport", "transport"),
    taking.field("acknowledgement", "acknowledgement"),
  ]);
