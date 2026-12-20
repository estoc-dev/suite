import { identityKit, type Signature } from "@estoc/identity";
import { type Child, h } from "./dom.ts";
import { embeddedView } from "./reading-view.ts";
import type { PageRenderer, PageRendering, ReadingViews } from "./renderer.ts";

// why: said beside the links, as they do not say by which identity versions the signature is honored.
const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one in the same file among them.";

const { signatures } = identityKit;

function signatureView({ signedIdentity, key, signedObject }: Signature, { linkView }: ReadingViews): Child {
  return [
    h(
      "dl",
      { class: "head" },
      h("dt", null, "Identifier"),
      h("dd", null, linkView(signedIdentity.identity.identifier)),
      h("dt", null, "Key"),
      h("dd", null, linkView(key.link)),
      h("dt", null, "Object"),
      h("dd", null, linkView(signedObject)),
    ),
    h("p", { class: "note" }, honoredBy),
  ];
}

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
  viewOf: ({ signature, object }, views) => ({ view: [signatureView(signature, views), embeddedView(object, views)] }),
};
