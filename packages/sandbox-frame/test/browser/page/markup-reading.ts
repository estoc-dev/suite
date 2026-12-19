import type { Body } from "../../../src/index.ts";
import type { MarkupBodyData } from "./markup-body.ts";

export const readMarkup = ({ markup }: MarkupBodyData): Body => ({ html: markup });
