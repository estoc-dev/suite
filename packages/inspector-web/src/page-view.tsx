import { bundleExtension } from "@estoc/bundle";
import { type InspectorPage, InspectorPageContext, messageOf, quantityOf, RenderingView } from "@estoc/inspector";
import type { Link } from "@estoc/object";
import type { ReactNode } from "react";
import { fragmentOf } from "./address.ts";
import { BlobListView } from "./blob-list-view.tsx";
import type { FileFailure, Load, Page, ShownFile } from "./page.ts";

export interface PageActions {
  openFile(file: File): void;
  openAddress(text: string): void;
  followLink(load: Load, link: Link<unknown>): void;
}

function FilePicker({ label, openFile }: { label: string } & Pick<PageActions, "openFile">) {
  return (
    <label className="button">
      {label}
      <input
        type="file"
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.[0];
          if (file !== undefined) openFile(file);
        }}
      />
    </label>
  );
}

function AddressForm({ openAddress }: Pick<PageActions, "openAddress">) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const text = new FormData(event.currentTarget).get("address");
        if (typeof text === "string") openAddress(text);
      }}
    >
      <input
        name="address"
        type="url"
        required
        pattern="https?://.+"
        title="An address that starts with https:// or http://"
        placeholder={`https://example.com/post${bundleExtension}`}
        aria-label={`Address of an ${bundleExtension} file`}
      />
      <button type="submit" className="button">
        Open
      </button>
    </form>
  );
}

function FailureView({ failure }: { failure: FileFailure }) {
  const name = <span className="mono">{failure.name}</span>;
  switch (failure.kind) {
    case "unread":
      return (
        <>
          <p>{name} could not be read.</p>
          <p className="note">{messageOf(failure.error)}</p>
        </>
      );
    case "unfetched":
      return (
        <>
          <p>{name} could not be fetched.</p>
          <p className="note">
            If the site can be reached, check that it lets other pages read the file, which it does with the header{" "}
            <span className="mono">access-control-allow-origin</span>.
          </p>
          <p className="note">{messageOf(failure.error)}</p>
        </>
      );
    case "unserved":
      return (
        <p>
          {name} could not be fetched: the site answered with status {failure.status}.
        </p>
      );
    case "refused": {
      const { error } = failure;
      const cause = error instanceof Error ? error.cause : undefined;
      return (
        <>
          <p>
            {name} is not a bundle: {messageOf(error)}.
          </p>
          {cause !== undefined && <p className="note">{messageOf(cause)}</p>}
        </>
      );
    }
    case "incomplete":
      return (
        <>
          <p>
            {name} does not hold the closure of its root: {messageOf(failure.error)}.
          </p>
          <p className="note">
            This page reads nothing but the file, so it opens a bundle only with every blob that its root links to,
            directly or through others.
          </p>
        </>
      );
  }
}

function StartView({
  openFile,
  openAddress,
  children,
}: Pick<PageActions, "openFile" | "openAddress"> & { children?: ReactNode }) {
  return (
    <main>
      {children}
      <section className="drop">
        <p>
          Drop an <span className="mono">{bundleExtension}</span> file anywhere on the page, or choose one.
        </p>
        <FilePicker label="Choose a file…" openFile={openFile} />
        <p className="note">The file is read in this page, and is sent nowhere.</p>
      </section>
      <section className="remote">
        <p>Or open one by its address on a site.</p>
        <AddressForm openAddress={openAddress} />
        <p className="note">This page fetches it from that site, which has to let other pages read it.</p>
      </section>
    </main>
  );
}

function OutsideLinkView({ link }: { link: Link<unknown> }) {
  return (
    <>
      <dl className="head">
        <dt>Link</dt>
        <dd>
          <span className="mono">{link}</span>
        </dd>
      </dl>
      <p className="note">The root does not link to this blob, directly or through other objects.</p>
    </>
  );
}

function FileView({ file: { closure, blobs, link, rendering } }: { file: ShownFile }) {
  return (
    <main>
      <h1>{link === closure.root.link ? "Root" : rendering === undefined ? "Outside the closure" : "Blob"}</h1>
      {/* why: keyed by the link, so another blob is shown from the start of its fields, where React would keep the
      element that the one before was scrolled in. */}
      <section key={link} className="card">
        {rendering === undefined ? <OutsideLinkView link={link} /> : <RenderingView rendering={rendering} />}
      </section>
      <h2>
        Blobs in the closure <span className="muted">· {blobs.length}</span>
      </h2>
      <BlobListView blobs={blobs} shownLink={link} />
    </main>
  );
}

const composeInspectorPage = (
  frameScript: string,
  load: Load,
  followLink: PageActions["followLink"],
): InspectorPage => ({
  frameScript,
  blobSourceName: "the same file",
  addressOf: (link) => fragmentOf({ bundleUrl: load.bundleUrl, link }),
  followLink: (link) => followLink(load, link),
});

function HeaderView({ page, openFile }: { page: Page } & Pick<PageActions, "openFile">) {
  if (page.kind !== "open")
    return (
      <header>
        <span className="brand">Inspector</span>
      </header>
    );
  return (
    <header>
      {/* biome-ignore lint/a11y/useValidAnchor: this is the address of the start page in this document, which holds the loads, and which a link to its whole address would have the browser load anew. */}
      <a className="brand link" href="#">
        Inspector
      </a>
      <span>
        <span className="mono">{page.name}</span>
        <span className="muted"> · {quantityOf(page.bytes.length, "byte", "bytes")}</span>
      </span>
      <FilePicker label="Open another…" openFile={openFile} />
    </header>
  );
}

export interface PageViewProps {
  readonly page: Page;
  readonly actions: PageActions;
  readonly frameScript: string;
}

function MainView({ page, actions: { openFile, openAddress, followLink }, frameScript }: PageViewProps) {
  switch (page.kind) {
    case "open":
      return (
        <InspectorPageContext value={composeInspectorPage(frameScript, page.load, followLink)}>
          <FileView file={page} />
        </InspectorPageContext>
      );
    case "reading":
    case "fetching":
      return (
        <main>
          <p role="status">
            {page.kind === "reading" ? "Reading" : "Fetching"} <span className="mono">{page.name}</span>…
          </p>
        </main>
      );
    case "closed":
      return <StartView openFile={openFile} openAddress={openAddress} />;
    default:
      return (
        <StartView openFile={openFile} openAddress={openAddress}>
          <div className="failure" role="alert">
            <FailureView failure={page} />
          </div>
        </StartView>
      );
  }
}

export function PageView(props: PageViewProps) {
  return (
    <>
      <HeaderView page={props.page} openFile={props.actions.openFile} />
      <MainView {...props} />
    </>
  );
}
