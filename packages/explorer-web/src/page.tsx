import { type Channel, Client } from "@estoc/explorer";
import { render } from "@solidjs/web";
import { App } from "./app.tsx";

/**
 * Shows what the runtime at the other end of `channel` holds. Once the channel closes every call
 * fails, and the document says so in the words it has for that.
 */
export function showExplorer(channel: Channel): void {
  // Made here and not in the markup, where a property is read anew each time it is used.
  const client = new Client({
    send: (message) => channel.send(message),
    receive: (onMessage, onClose) =>
      channel.receive(onMessage, () => {
        onClose();
        document.querySelector("#closed")?.removeAttribute("hidden");
      }),
    close: () => channel.close(),
  });
  render(() => <App source={client} />, document.querySelector("#app") as HTMLElement);
}
