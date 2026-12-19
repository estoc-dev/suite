import { Implementations } from "@estoc/object";
import { serveBodies } from "../../../src/index.ts";
import { markupBody } from "./markup-body.ts";

serveBodies(window, new Implementations([markupBody]));
