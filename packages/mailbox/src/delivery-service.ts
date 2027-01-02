import { Closure, DataObject, type DataOf, encodeObject } from "@estoc/object";
import { type Service, singleAttemptService } from "@estoc/task";
import { requestsWithoutOutcome } from "./deliveries.ts";
import { type Options, readMailbox, UndeliveredMessage } from "./mailbox.ts";
import { type deliverBundleSchema, deliveryOutcomeSchema, mailboxSchema } from "./schema.ts";

type Outcome = Pick<DataOf<typeof deliveryOutcomeSchema>, "isAccepted" | "problem">;

async function deliver(request: DataObject<typeof deliverBundleSchema>, options: Options): Promise<Outcome> {
  const { bundle, mailbox: mailboxLink } = request.data;
  try {
    const mailbox = new DataObject(await request.readLinkedObject(mailboxLink.link), mailboxSchema);
    const closure = await Closure.readFrom(await request.readLinkedObject(bundle.link));
    await (await readMailbox(mailbox, options)).send(closure);
    return { isAccepted: true };
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    const isKnown = !(error instanceof UndeliveredMessage && error.kind === "unknown");
    return isKnown ? { isAccepted: false, problem } : { problem };
  }
}

export const deliveryService = (options: Options): Service =>
  singleAttemptService(
    requestsWithoutOutcome,
    async (request, clock) => {
      const outcome = await deliver(request, options);
      return encodeObject(deliveryOutcomeSchema, { request, ...outcome, at: clock() });
    },
    (request, at) =>
      encodeObject(deliveryOutcomeSchema, {
        request,
        problem: "no outcome was recorded before the store was opened again",
        at,
      }),
  );
