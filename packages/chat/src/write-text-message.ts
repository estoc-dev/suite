import { writeMessage, writeMessageAs } from "@estoc/correspondence";
import { signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { textSchema } from "./text.ts";

/**
 * why: the result is that of the `writeMessage` of `@estoc/correspondence`, as the message is written
 * here and not sent, and the `sendMessage` of `@estoc/correspondence` takes what this gives.
 */
export const writeTextMessage = actionOver(
  schema("Write Text Message", {
    actor: link<DataObject<typeof signedIdentitySchema>>(),
    to: link(),
    text: string(),
  }),
  writeMessage.resultSchema,
  async (request, reading, clock) => {
    const { actor, to, text } = request.data;
    return writeMessageAs(
      await actorFor(await request.readLinkedObject(actor.link), reading),
      await request.readLinkedObject(to.link),
      encodeObject(textSchema, { text }),
      reading,
      clock(),
    );
  },
).taking("actor", signedIdentitySchema);
