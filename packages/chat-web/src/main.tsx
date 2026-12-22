import { Client, callsChannel, clearStore, Growth, growthChannel } from "@estoc/app";
import { ServingWorker } from "@estoc/channel";
import { createRoot } from "react-dom/client";
import { chatFiles } from "./chat-files.ts";
import { ChatView } from "./chat-view.tsx";
import { ClearStoreButton } from "./clear-store-button.tsx";

// why: Vite bundles the worker it finds at an address that is made this way.
const worker = new ServingWorker(new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
// why: the page does not wait for the worker to open the store, as what is sent before that waits in the port.
const client = new Client(callsChannel(worker));
const growth = new Growth(growthChannel(worker));
const app = document.querySelector("#app");
if (app === null) throw new Error("the page holds no element #app");
createRoot(app).render(<ChatView source={client} growth={growth} carrierOrigin={CARRIER_ORIGIN} />);
const footer = document.querySelector("footer");
if (footer === null) throw new Error("the page holds no footer");
// why: in a root of its own, as React takes the whole of a root off the page where a view in it throws on what the
// store holds.
createRoot(footer).render(<ClearStoreButton onClear={() => clearStore(worker, chatFiles)} />);
