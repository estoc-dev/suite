import { writeMessage, writeMessageAs } from "@estoc/correspondence";
import { identityKit, identitySchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { textSchema } from "./text.ts";

/**
 * why: the result is that of the `writeMessage` of `@estoc/correspondence`, as the message is written
 * here and not sent, and the `sendMessage` of `@estoc/correspondence` takes what this gives.
 */
export const writeTextMessage = actionOver(
  schema("Write Text Message", {
    actor: link<DataObject<typeof identitySchema>>(),
    to: link<DataObject<typeof identitySchema>>(),
    text: string(),
  }),
  writeMessage.resultSchema,
  async (request, reading, clock) => {
    const { actor, to, text } = request.data;
    return writeMessageAs(
      await identityKit.identities.read(await request.readLinkedObject(actor.link)),
      new DataObject(await request.readLinkedObject(to.link), identitySchema),
      encodeObject(textSchema, { text }),
      reading,
      clock(),
    );
  },
)
  .taking("actor", identitySchema)
  .taking("to", identitySchema);
