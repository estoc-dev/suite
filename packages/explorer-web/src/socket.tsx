import { socketChannel } from "@estoc/websocket";
import { showExplorer } from "./page.tsx";

// why: the page does not wait for the socket to open, as a navigation made before that is its to show
// too, and a socket that does not open closes, which the page then says.
showExplorer(socketChannel(new WebSocket(`${location.origin.replace("http", "ws")}/channel`)));
