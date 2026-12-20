import { identityKit, type Signature } from "@estoc/identity";
import { EmbeddedView } from "./reading-view.tsx";
import type { PageRenderer, PageRendering } from "./renderer.ts";
import { linkView } from "./value-view.tsx";

const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one that the store holds among them.";

const { signatures } = identityKit;

export const signatureRenderer: PageRenderer<
  { readonly signature: Signature; readonly object: PageRendering },
  typeof signatures.schema
> = {
  name: "a signature",
  schema: signatures.schema,
  read: async (object, { reader, embed }) => {
    const signature = await signatures.verify(object, reader);
    return { signature, object: await embed(signature.signedObject) };
  },
  viewOf: ({ signature: { signedIdentity, key, signedObject }, object }) => ({
    view: (
      <>
        <dl className="head">
          <dt>Identifier</dt>
          <dd>{linkView(signedIdentity.identity.identifier)}</dd>
          <dt>Key</dt>
          <dd>{linkView(key.link)}</dd>
          <dt>Object</dt>
          <dd>{linkView(signedObject)}</dd>
        </dl>
        <p className="note">{honoredBy}</p>
        <EmbeddedView rendering={object} />
      </>
    ),
  }),
};
