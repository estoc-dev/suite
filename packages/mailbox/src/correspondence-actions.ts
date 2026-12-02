import { identityKit, type SignedIdentityData, signedIdentitySchema } from "@estoc/identity";
import { actorFor } from "@estoc/keyring";
import { type EncodedObject, type Link, LinkValue } from "@estoc/object";
import { array, link, schema } from "@estoc/schema";
import { actionOver, type Tasks } from "@estoc/store";
import type { Correspondence } from "./correspondence.ts";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { type MailboxData, mailboxSchema } from "./schema.ts";

const { signedIdentities } = identityKit;
const signedIdentityLink = () => link<EncodedObject<SignedIdentityData>>();

async function correspondenceAs(actor: Link<unknown>, tasks: Tasks, options: Options): Promise<Correspondence> {
  return new Post(tasks, options).correspondenceAs(await tasks.run((task) => actorFor(actor, task)));
}

export const grant = actionOver(
  schema("Grant", {
    actor: signedIdentityLink(),
    to: signedIdentityLink(),
    mailboxes: array(link<EncodedObject<MailboxData>>()),
  }),
  schema("Signed Grant", { signature: link() }),
  async ({ actor, to, mailboxes }, tasks) => {
    // why: a grant is signed and recorded, and goes out by no transport, so it is given none.
    const correspondence = await correspondenceAs(actor.link, tasks, { transports: [] });
    const signature = await correspondence.grant(
      await tasks.run((task) => signedIdentities.read(to.link, task)),
      mailboxes.map((mailbox) => mailbox.link),
    );
    return { signature: new LinkValue(signature.link) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("to", signedIdentitySchema)
  .taking("mailboxes", mailboxSchema);

export const sendTo = actionOver(
  schema("Send To", { actor: signedIdentityLink(), to: signedIdentityLink(), root: link() }),
  schema("Delivered Bundle", { outbounds: array(link<EncodedObject>()) }),
  async ({ actor, to, root }, tasks, environment: Options) => {
    const correspondence = await correspondenceAs(actor.link, tasks, environment);
    const recipient = await tasks.run((task) => signedIdentities.read(to.link, task));
    const deliveries = await correspondence.send(recipient, root.link);
    return { outbounds: deliveries.map((delivery) => new LinkValue(delivery.link)) };
  },
)
  .taking("actor", signedIdentitySchema)
  .taking("to", signedIdentitySchema);
