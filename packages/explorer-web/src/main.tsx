import { portChannel } from "@estoc/explorer";
import { showExplorer } from "./page.tsx";

// Vite resolves the name as it does that of an import, and bundles the worker it finds there.
const worker = new Worker(new URL("@estoc/explorer/worker", import.meta.url), { type: "module" });
const { port1, port2 } = new MessageChannel();
worker.postMessage(port2, [port2]);
const channel = portChannel(port1);
// A worker that did not load, or that threw what nothing in it caught, closes no port.
worker.addEventListener("error", () => channel.close());
// The page does not wait for the worker to open the store: what is sent before that waits in the port.
showExplorer(channel);
