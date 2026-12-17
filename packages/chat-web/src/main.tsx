import { Client, callsChannel, Growth, growthChannel } from "@estoc/app";
import { ServingWorker } from "@estoc/channel";
import { render } from "@solidjs/web";
import { ChatView } from "./chat-view.tsx";

// why: Vite bundles the worker it finds at an address that is made this way.
const worker = new ServingWorker(new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
// why: the page does not wait for the worker to open the store, as what is sent before that waits in the port.
const client = new Client(callsChannel(worker));
const growth = new Growth(growthChannel(worker));
const app = document.querySelector("#app");
if (app === null) throw new Error("the page holds no element #app");
render(() => <ChatView source={client} growth={growth} serviceOrigin={MAILBOX_SERVICE_ORIGIN} />, app);
