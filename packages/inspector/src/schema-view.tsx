import type { Schema } from "@estoc/object";
import { LinkView } from "./link-view.tsx";

// why: a title is the one the schema gave itself, so it is shown beside the link of the schema, which
// is what tells one schema from another of the same title.
export function SchemaView({ schema: { title, link } }: { schema: Schema }) {
  return (
    <>
      <span className="title">{title}</span> <LinkView link={link} />
    </>
  );
}
