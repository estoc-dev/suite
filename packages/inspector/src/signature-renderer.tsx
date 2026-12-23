import { identityKit, type Signature } from "@estoc/identity";
import { EmbeddingView } from "./embedding-view.tsx";
import { useInspectorPage } from "./inspector-page.ts";
import { LinkView } from "./link-view.tsx";
import type { Embedding, Renderer } from "./renderer.ts";

const { signatures } = identityKit;

interface SignatureReading {
  readonly signature: Signature;
  readonly object: Embedding;
}

function SignatureView({ signature: { signedIdentity, key }, object }: SignatureReading) {
  const { blobSourceName } = useInspectorPage();
  return (
    <>
      <dl className="head">
        <dt>Identifier</dt>
        <dd>
          <LinkView link={signedIdentity.identity.identifier} />
        </dd>
        <dt>Key</dt>
        <dd>
          <LinkView link={key.link} />
        </dd>
        <dt>Object</dt>
        <dd>
          <LinkView link={object.link} />
        </dd>
      </dl>
      <p className="note">
        Honored by the identity version it carries and those that version follows alone. The page looks at no others to
        verify it, a later one in {blobSourceName} among them.
      </p>
      <EmbeddingView embedding={object} />
    </>
  );
}

export const signatureRenderer: Renderer<SignatureReading, typeof signatures.schema> = {
  name: "a signature",
  schema: signatures.schema,
  read: async (object, embed, scope) => ({
    signature: await signatures.verify(object, scope),
    object: await embed(object.data.object),
  }),
  viewOf: (reading) => ({ view: <SignatureView {...reading} /> }),
};
