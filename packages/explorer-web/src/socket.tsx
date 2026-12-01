import { socketChannel } from "@estoc/explorer";
import { showExplorer } from "./page.tsx";

// The page does not wait for the socket to open: a navigation made before that is its to show too.
// A socket that does not open closes too, which the page then says.
showExplorer(socketChannel(new WebSocket(`${location.origin.replace("http", "ws")}/channel`)));
