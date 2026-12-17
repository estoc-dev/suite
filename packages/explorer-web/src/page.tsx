import { Client } from "@estoc/app";
import type { Channel } from "@estoc/channel";
import { render } from "@solidjs/web";
import { App } from "./app.tsx";

export function showExplorer(channel: Channel): void {
  // why: made here and not in the markup, where a property is read anew each time it is used.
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
  render(() => <App source={client} />, app);
}
