import { listedAction, runAtEachHead, Trigger } from "@estoc/app";
import { deliver } from "./deliver.ts";
import type { Options } from "./mailbox.ts";
import { pendingDispatches } from "./recorded-dispatches.ts";

/**
 * - must: list the trigger in the app of each program whose Dispatches are to be sent with nothing else asking
 *   for each.
 * - why: no delivery is awaited before the next is asked for, so a Dispatch whose mailbox gives no answer keeps
 *   no other waiting.
 */
export const dispatchDelivery = (environment: Options) =>
  new Trigger(listedAction(deliver.boundTo(environment)), async (host, signal) => {
    const deliveries: Promise<void>[] = [];
    await runAtEachHead(host, signal, async (reading) => {
      for (const row of await reading.bind(pendingDispatches).readRoots()) {
        const dispatch = await row.readLinkedBlob(row.data.dispatch.link);
        deliveries.push(
          host.perform({ dispatch }).then(
            () => undefined,
            () => undefined,
          ),
        );
      }
    });
    await Promise.all(deliveries);
  });
