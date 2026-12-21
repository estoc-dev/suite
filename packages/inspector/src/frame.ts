import { bodies } from "@estoc/blog";
import { serveBodies } from "@estoc/sandbox-frame";
import bodyStyle from "./body.css?inline";

serveBodies(window, bodies);
// why: the document of the frame fetches nothing, so its style comes in the script.
const style = document.createElement("style");
style.textContent = bodyStyle;
document.head.append(style);
