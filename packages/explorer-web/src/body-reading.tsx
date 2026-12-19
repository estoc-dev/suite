import { bodies } from "@estoc/blog";
import type { Body } from "@estoc/sandbox-frame";
import type { ReadingAs } from "./reading.ts";

export const bodyReading: ReadingAs<Body> = {
  name: "the body of a post",
  implementations: bodies,
  // biome-ignore lint/security/noDangerouslySetInnerHtml: the markup is what `bodies` rendered, which shows HTML written in the text as text.
  viewOf: ({ html }) => <div className="rendered" dangerouslySetInnerHTML={{ __html: html }} />,
};
