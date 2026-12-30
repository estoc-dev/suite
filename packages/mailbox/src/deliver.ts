import { listedAction, runAtEachHead, Trigger } from "@estoc/app";
import { DataObject, type Link } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { unboundActionOver } from "@estoc/task";
import { type Options, UndeliveredMessage } from "./mailbox.ts";
import { Post } from "./post.ts";
import { undeliveredDispatches } from "./recorded-dispatches.ts";
import { dispatchSchema, type outboundSchema } from "./schema.ts";

export const deliver = unboundActionOver(
  schema("Deliver", { dispatch: link<DataObject<typeof dispatchSchema>>() }),
  schema("Delivered Dispatch", { outbound: link<DataObject<typeof outboundSchema>>() }),
  async (request, _reading, _clock, environment: Options) => {
    const dispatch = new DataObject(await request.readLinkedObject(request.data.dispatch.link), dispatchSchema);
    const outbound = await new Post(environment).deliver(dispatch);
    return { result: { outbound }, roots: [outbound] };
  },
).taking("dispatch", dispatchSchema);

/**
 * - must: list the trigger in the app of each program that records a Dispatch, as nothing else delivers one.
 * - why: a Dispatch that its mailbox turns back as gone or as refused is not delivered again while this runs,
 *   as the transport says that the same sent again is turned back again. Nothing in the store says so, and the
 *   Dispatch is delivered again the next time this runs.
 * - must: what receives at a mailbox takes a bundle that comes twice for one, as two programs that run this over
 *   one store may each deliver a Dispatch, of which the store then records the one Outbound.
 */
export const dispatchDelivery = (environment: Options) =>
  new Trigger(listedAction(deliver.boundTo(environment)), async (host, signal) => {
    const turnedBackDispatches = new Set<Link<unknown>>();
    await runAtEachHead(host, signal, async (reading) => {
      const rows = Array.from(await reading.bind(undeliveredDispatches).readRoots());
      const deliveries = await Promise.allSettled(
        rows
          .filter(({ data }) => !turnedBackDispatches.has(data.dispatch.link))
          .map(async (row) => {
            const { link } = row.data.dispatch;
            try {
              await host.perform({ dispatch: await row.readLinkedBlob(link) });
            } catch (error) {
              if (!(error instanceof UndeliveredMessage) || error.kind === "later") throw error;
              turnedBackDispatches.add(link);
            }
          }),
      );
      const failure = deliveries.find((delivery) => delivery.status === "rejected");
      if (failure !== undefined) throw failure.reason;
    });
  });
