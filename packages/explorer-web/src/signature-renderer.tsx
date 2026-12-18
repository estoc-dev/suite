import { identityKit, type SignatureData, signatureSchema } from "@estoc/identity";
import type { Renderer } from "@estoc/inspector";
import type { View } from "./view.ts";

const honoredBy =
  "Honored by the identity version it carries and those that version follows alone. The page looks at no others to verify it, a later one that the store holds among them.";

export const signatureRenderer: Renderer<SignatureData, View> = {
  schema: signatureSchema,
  async viewOf(signature, { reader, linkView, embed }) {
    const { signedIdentity, key, object } = await identityKit.signatures.verify(signature, reader);
    return () => (
      <>
        <dl class="head">
          <dt>Identifier</dt>
          <dd>{linkView(signedIdentity.identity.identifier)()}</dd>
          <dt>Key</dt>
          <dd>{linkView(key.link)()}</dd>
          <dt>Object</dt>
          <dd>{linkView(object)()}</dd>
        </dl>
        <p class="note">{honoredBy}</p>
        {embed(object)()}
      </>
    );
  },
};
