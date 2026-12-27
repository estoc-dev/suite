import type { Link } from "@estoc/object";
import type { Grouping } from "./groups.ts";
import type { Query } from "./queries.ts";

/** why: gives each definition once, as one that several others are declared of is reached by way of each of them. */
export function collectDefinitions(query: Query): (Query | Grouping)[] {
  const definitions = new Map<Link<unknown>, Query | Grouping>();
  const visit = (definition: Query | Grouping): void => {
    const { object, dependencies } = definition.node;
    if (definitions.has(object.link)) return;
    definitions.set(object.link, definition);
    dependencies.forEach(visit);
  };
  visit(query);
  return [...definitions.values()];
}
