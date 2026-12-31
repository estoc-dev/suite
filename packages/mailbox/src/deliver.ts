import { listedAction, runAtEachHead, Trigger } from "@estoc/app";
import { DataObject, type Link } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import type { Options } from "./mailbox.ts";
import { Post } from "./post.ts";
import { pendingDispatches } from "./recorded-dispatches.ts";
import { dispatchSchema, type outboundSchema, type undeliveredDispatchSchema } from "./schema.ts";

export const deliver = unboundActionOver(
  schema("Deliver", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  schema("Sent Dispatch", {
    outcome: link<DataObject<typeof outboundSchema> | DataObject<typeof undeliveredDispatchSchema>>(),
  }),
  async (request, _reading, _clock, environment: Options) => {
    const dispatch = new DataObject(await request.readLinkedObject(request.data.dispatch.link), dispatchSchema);
    const outcome = await new Post(environment).deliver(dispatch);
    return { result: { outcome }, roots: [outcome] };
  },
).taking("dispatch", dispatchSchema);

/**
 * - must: list the trigger in the app of each program whose Dispatches are to be sent with nothing else asking
 *   for each.
 * - why: each pending Dispatch is sent once while this runs and apart from the others, so one whose mailbox
 *   gives no answer keeps no other waiting. One whose `deliver` fails leaves no record and stays pending, and is
 *   sent the next time this runs.
 * - must: what receives at a mailbox takes a bundle that comes twice for one, as two programs that run this over
 *   one store may each send a Dispatch.
 */
export const dispatchDelivery = (environment: Options) =>
  new Trigger(listedAction(deliver.boundTo(environment)), async (host, signal) => {
    const deliveries = new Map<Link<unknown>, Promise<void>>();
    await runAtEachHead(host, signal, async (reading) => {
      for (const row of await reading.bind(pendingDispatches).readRoots()) {
        const { link } = row.data.dispatch;
        if (deliveries.has(link)) continue;
        const dispatch = await row.readLinkedBlob(link);
        deliveries.set(
          link,
          host.perform({ dispatch }).then(
            () => undefined,
            () => undefined,
          ),
        );
      }
    });
    await Promise.all(deliveries.values());
  });
