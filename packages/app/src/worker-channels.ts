import { type Channel, refuseCalls, serveWorkerChannels, workerChannel } from "@estoc/channel";
import type { Runtime } from "./runtime.ts";

const callsChannelName = "calls";
const growthChannelName = "growth";

type ServingWorker = Pick<Worker, "postMessage" | "addEventListener">;

/**
 * - must: the worker called `serveInWorker`.
 * - must: whoever terminates the worker closes the channel too.
 */
export function callsChannel(worker: ServingWorker): Channel {
  return workerChannel(worker, callsChannelName);
}

/**
 * - must: the worker called `serveInWorker`.
 * - must: whoever terminates the worker closes the channel too.
 */
export function growthChannel(worker: ServingWorker): Channel {
  return workerChannel(worker, growthChannelName);
}

/**
 * must: call this as the worker starts and before it awaits anything, so the listener is in place for
 * a channel that a page opens as soon as the worker is made.
 */
export function serveRuntimeChannels(scope: Pick<EventTarget, "addEventListener">, runtime: Promise<Runtime>): void {
  const services = runtime.then(
    (openRuntime) => ({
      serve: (channel: Channel) => openRuntime.serve(channel),
      tellOfGrowth: (channel: Channel) => openRuntime.tellOfGrowth(channel),
    }),
    (error: unknown) => ({
      serve: (channel: Channel) => refuseCalls(channel, error),
      tellOfGrowth: async (channel: Channel) => channel.close(),
    }),
  );
  serveWorkerChannels(scope, [
    [callsChannelName, async (channel) => (await services).serve(channel)],
    [growthChannelName, async (channel) => (await services).tellOfGrowth(channel)],
  ]);
}
