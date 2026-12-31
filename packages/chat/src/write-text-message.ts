import { writeMessage, writeMessageAs } from "@estoc/correspondence";
import { identityKit, signedIdentitySchema } from "@estoc/identity";
import { type DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { textSchema } from "./text.ts";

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
      await identityKit.signedIdentities.read(await request.readLinkedObject(actor.link)),
      await request.readLinkedObject(to.link),
      encodeObject(textSchema, { text }),
      reading,
      clock(),
    );
  },
).taking("actor", signedIdentitySchema);
