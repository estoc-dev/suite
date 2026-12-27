import type { Client } from "@estoc/app";
import type { ChatMessageData } from "@estoc/chat";
import type { sendMessage } from "@estoc/correspondence";
import type { DataWithTargetsOf } from "@estoc/object";
import { describe, expectTypeOf, it } from "vitest";

describe("what a client reads at the link that a chat message holds to its message", () => {
  it("is what sendMessage is performed on", () => {
    const readMessage = (client: Client, { message }: ChatMessageData) => client.readBlob(message.link);
    expectTypeOf(readMessage).returns.resolves.toExtend<
      DataWithTargetsOf<typeof sendMessage.requestSchema>["message"]
    >();
  });
});
