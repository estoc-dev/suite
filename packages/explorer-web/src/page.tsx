import { Client } from "@estoc/app";
import type { Channel } from "@estoc/channel";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";

export function showExplorer(channel: Channel): void {
  const client = new Client({
    send: (message) => channel.send(message),
    receive: (onMessage, onClose) =>
      channel.receive(onMessage, () => {
        onClose();
        document.querySelector("#closed")?.removeAttribute("hidden");
      }),
    close: () => channel.close(),
  });
  const app = document.querySelector("#app");
  if (app === null) throw new Error("the page holds no element #app");
  createRoot(app).render(<App source={client} />);
}
