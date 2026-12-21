import { LinkView, quantityOf } from "@estoc/inspector";
import type { ReactNode } from "react";
import type { LinkSetPage } from "./link-page.ts";
import { fragmentOf, type LinkSet, type LinksPlace } from "./place.ts";

export function remainingLinksView(
  { links, linkCount, revision }: Pick<LinkSetPage, "links" | "linkCount" | "revision">,
  set: LinkSet,
): ReactNode {
  return (
    linkCount > links.length && (
      <p className="note remaining">
        The first {links.length} of{" "}
        <a className="link" href={fragmentOf({ ...set, revision })}>
          {quantityOf(linkCount, "object", "objects")}
        </a>
        .
      </p>
    )
  );
}

export function LinksView({ place, page }: { place: LinksPlace; page: LinkSetPage }) {
  const placeAt = (from: number | undefined): LinksPlace | undefined =>
    from === undefined ? undefined : { ...place, from, revision: page.revision };
  const previous = placeAt(page.previous);
  const next = placeAt(page.next);
  return (
    <>
      <h1>{"objectsOf" in place ? "Objects" : "sourcesOf" in place ? "Linked from" : "Schemas"}</h1>
      <p className="note">
        {"objectsOf" in place ? (
          <>
            The objects the store holds that fit <LinkView link={place.objectsOf} />.
          </>
        ) : "sourcesOf" in place ? (
          <>
            The objects the store holds that link to <LinkView link={place.sourcesOf} />.
          </>
        ) : (
          <>The objects the store holds whose kind is the schema root.</>
        )}{" "}
        Read from every blob the store holds, so one may be an object that a stranger sent.
      </p>
      <section className="card">
        {page.links.length > 0 ? (
          <ul className="items sources">
            {page.links.map((link) => (
              <li key={link}>
                <LinkView link={link} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">The page has no objects.</p>
        )}
      </section>
      <nav className="turns">
        {previous !== undefined && (
          <a className="link" href={fragmentOf(previous)}>
            Previous
          </a>
        )}
        <span className="muted">
          {page.links.length > 0 ? (
            <>
              Objects {page.start + 1} to {page.start + page.links.length} of {page.linkCount.toLocaleString("en")}
            </>
          ) : (
            quantityOf(page.linkCount, "object", "objects")
          )}
        </span>
        {next !== undefined && (
          <a className="link" href={fragmentOf(next)}>
            Next
          </a>
        )}
      </nav>
    </>
  );
}
