import { identityKit, type Signature } from "@estoc/identity";
import { EmbeddingView } from "./embedding-view.tsx";
import { LinkView } from "./link-view.tsx";
import type { Embedding, Renderer } from "./renderer.ts";

const { signatures } = identityKit;

interface SignatureReading {
  readonly signature: Signature;
  readonly object: Embedding;
}

function SignatureView({ signature: { identity }, object }: SignatureReading) {
  return (
    <>
      <dl className="head">
        <dt>Identity</dt>
        <dd>
          <LinkView link={identity.link} />
        </dd>
        <dt>Object</dt>
        <dd>
          <LinkView link={object.link} />
        </dd>
      </dl>
      <EmbeddingView embedding={object} />
    </>
  );
}

export const signatureRenderer: Renderer<SignatureReading, typeof signatures.schema> = {
  name: "a signature",
  schema: signatures.schema,
  read: async (object, embed) => ({
    signature: await signatures.verify(object),
    object: await embed(object.data.object),
  }),
  viewOf: (reading) => ({ view: <SignatureView {...reading} /> }),
};
