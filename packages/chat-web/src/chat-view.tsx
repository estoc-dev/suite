import { type Client, receiveBundleFile } from "@estoc/app";
import { type ChatMessageData, textSchema } from "@estoc/chat";
import { messageSchema, type RecordedContactData, recordCard, sendMessage } from "@estoc/correspondence";
import type { signatureSchema } from "@estoc/identity";
import { signObjectSchema } from "@estoc/keyring";
import { type BlobAt, type DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cardFileIn, cardFragmentOf } from "./card-link.ts";
import { type ChatReading, readChat, type WrittenCard } from "./chat-reading.ts";
import { type Conversation, conversationsOf } from "./conversations.ts";
import { MessageTime } from "./message-time.tsx";
import { makeCardAtCarrier } from "./start.ts";

type ChatSource = Pick<
  Client,
  "snapshot" | "readHeadOtherThan" | "perform" | "writeRoot" | "bundleFileOf" | "readBlob"
>;

type Failure = { readonly error: unknown };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const failureView = (failure: Failure): ReactNode => (
  <p className="problem" role="alert">
    {messageOf(failure.error)}
  </p>
);

const shortNameOf = (identity: Link<unknown>): string => `${identity.slice(0, 15)}…`;

function useSubmission<A extends readonly unknown[]>(run: (...parameters: A) => Promise<void>) {
  const [isRunning, setIsRunning] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  return {
    isRunning,
    failure,
    async submit(...parameters: A): Promise<void> {
      setIsRunning(true);
      setFailure(
        await run(...parameters).then(
          () => undefined,
          (error: unknown) => ({ error }),
        ),
      );
      setIsRunning(false);
    },
  };
}

function StartForm({ carrierOrigin, onStart }: { carrierOrigin: string; onStart: (name: string) => Promise<void> }) {
  const submission = useSubmission(onStart);
  const field = useRef<HTMLInputElement>(null);
  return (
    <main className="start">
      <h1>Chat</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
          const name = field.current!.value.trim();
          if (name !== "") void submission.submit(name);
        }}
      >
        <fieldset disabled={submission.isRunning}>
          <label>
            Your name
            <input ref={field} type="text" autoComplete="off" />
          </label>
          <p className="foot">
            <button type="submit">Start</button>
          </p>
        </fieldset>
        {submission.failure !== undefined && failureView(submission.failure)}
      </form>
      <p className="note">
        Starting creates an identity that this browser keeps, opens a mailbox at {carrierOrigin} and makes a card of the
        name.
      </p>
    </main>
  );
}

function CardLink({ writtenCard }: { writtenCard: WrittenCard }) {
  const link = `${location.origin}${location.pathname}${cardFragmentOf(writtenCard.file)}`;
  const [isCopied, setIsCopied] = useState(false);
  return (
    <section className="self">
      <h1>{writtenCard.name}</h1>
      <p className="foot">
        <input type="text" readOnly aria-label="Link of your card" value={link} />
        <button
          type="button"
          className="quiet"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setIsCopied(true);
          }}
        >
          {isCopied ? "Copied" : "Copy"}
        </button>
      </p>
      <p className="note">
        Whoever opens the link of your card can add you to their contacts, which sends you their card.
      </p>
    </section>
  );
}

function OfferedCard({ onAdd, onDismiss }: { onAdd: () => Promise<void>; onDismiss: () => void }) {
  const submission = useSubmission(onAdd);
  return (
    <section className="offer">
      <p>The link that this page was opened at holds a card.</p>
      <p className="note">Adding it sends your card to the one it is of, so that they can write to you.</p>
      <fieldset disabled={submission.isRunning}>
        <p className="foot">
          <button type="button" onClick={() => void submission.submit()}>
            Add to contacts
          </button>
          <button type="button" className="quiet" onClick={onDismiss}>
            Not now
          </button>
        </p>
      </fieldset>
      {submission.failure !== undefined && failureView(submission.failure)}
    </section>
  );
}

function MessageForm({ isShown, onWrite }: { isShown: boolean; onWrite: (text: string) => Promise<void> }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const submission = useSubmission(async (form: HTMLFormElement, text: string) => {
    await onWrite(text);
    form.reset();
  });
  return (
    <form
      hidden={!isShown}
      onSubmit={(event) => {
        event.preventDefault();
        // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
        const text = field.current!.value;
        if (text.trim() !== "") void submission.submit(event.currentTarget, text);
      }}
    >
      {/* why: what is typed while the message is written would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={submission.isRunning}>
        <textarea
          ref={field}
          aria-label="Message"
          rows={2}
          onKeyDown={(event) => {
            // why: while a text is composed, Enter picks what the input method offers.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}
        />
        <button type="submit">Send</button>
      </fieldset>
      {submission.failure !== undefined && failureView(submission.failure)}
    </form>
  );
}

type StartedSend = "pending" | "sent" | Failure;

/**
 * why: what came of a send is kept by its message and not by the form that wrote the message, as a message
 * is also sent from the list, and the next is written while one is sent.
 */
function useSends(send: (message: ChatMessageData["message"]) => Promise<unknown>) {
  const [sendsByMessage, setSendsByMessage] = useState<ReadonlyMap<Link<unknown>, StartedSend>>(new Map());
  const put = (message: Link<unknown>, startedSend: StartedSend) =>
    setSendsByMessage((heldSends) => new Map(heldSends).set(message, startedSend));
  return {
    startedSendOf: (message: Link<unknown>): StartedSend | undefined => sendsByMessage.get(message),
    async start(message: ChatMessageData["message"]): Promise<void> {
      put(message.link, "pending");
      await send(message).then(
        () => put(message.link, "sent"),
        (error: unknown) => put(message.link, { error }),
      );
    },
  };
}

type Sends = ReturnType<typeof useSends>;

/** why: a reading taken after a write tells whether the store lists what came of it, which the write does not. */
async function readListedRow<Row>(
  read: () => Promise<ChatReading>,
  findRow: (reading: ChatReading) => Row | undefined,
  problem: string,
): Promise<Row> {
  const row = findRow(await read());
  if (row === undefined) throw new Error(problem);
  return row;
}

function SendOfMessage({
  what,
  startedSend,
  onSend,
}: {
  what: string;
  startedSend: StartedSend | undefined;
  onSend: () => void;
}) {
  if (startedSend === "sent") return null;
  if (startedSend === "pending") return <p className="note">Sending.</p>;
  return (
    <>
      {startedSend === undefined ? (
        <p className="note">No send of {what} is recorded.</p>
      ) : (
        <p className="problem" role="alert">
          {/* why: the mailbox may have taken a message whose `send` fails, as when its answer is lost. */}
          Whether its mailbox took the last send of {what} is not known: {messageOf(startedSend.error)}
        </p>
      )}
      <button type="button" className="quiet" onClick={onSend}>
        Send it
      </button>
    </>
  );
}

function ConversationView({
  self,
  conversation,
  sends,
  children,
}: {
  self: Link<unknown>;
  conversation: Conversation;
  sends: Sends;
  children: ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  // why: the list is scrolled before the browser paints it, so that it is not shown where it was first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list goes to its last message as it comes to show another conversation or another message, and stays where it was scrolled to otherwise.
  useLayoutEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [conversation.other.link, conversation.messages.length]);
  const ownUnsentCards = conversation.ownGivenCards.filter(({ outboundBundle }) => outboundBundle === undefined);
  return (
    <section className="conversation">
      <header className="foot" title={conversation.other.link}>
        <h2>{conversation.cardOfOther?.name ?? shortNameOf(conversation.other.link)}</h2>
        {conversation.cardOfOther !== undefined && (
          <span className="muted">{shortNameOf(conversation.other.link)}</span>
        )}
      </header>
      <ol ref={list} className="messages">
        {conversation.messages.map((message) => (
          <li key={message.message.link} className={message.from.link === self ? "message mine" : "message"}>
            <p className="text">{message.text}</p>
            <MessageTime at={message.at} />
            {message.from.link === self && message.outboundBundle === undefined && (
              <SendOfMessage
                what="this message"
                startedSend={sends.startedSendOf(message.message.link)}
                onSend={() => void sends.start(message.message)}
              />
            )}
          </li>
        ))}
      </ol>
      {conversation.messages.length === 0 && <p className="note">No messages yet.</p>}
      {ownUnsentCards.length > 0 && (
        <ul className="given-cards">
          {ownUnsentCards.map((card) => (
            <li key={card.message.link}>
              <SendOfMessage
                what="your card"
                startedSend={sends.startedSendOf(card.message.link)}
                onSend={() => void sends.start(card.message)}
              />
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

function Peers({
  label,
  conversations,
  shownOther,
  onPick,
  children,
}: {
  label: string;
  conversations: readonly Conversation[];
  shownOther: Link<unknown> | undefined;
  onPick: (other: Link<unknown>) => void;
  children?: ReactNode;
}) {
  return (
    <nav aria-label={label}>
      <h2>{label}</h2>
      {children}
      <ul>
        {conversations.map((conversation) => (
          <li key={conversation.other.link}>
            <button
              type="button"
              className="peer"
              title={conversation.other.link}
              aria-current={conversation.other.link === shownOther ? "true" : undefined}
              onClick={() => onPick(conversation.other.link)}
            >
              {conversation.cardOfOther === undefined ? (
                shortNameOf(conversation.other.link)
              ) : (
                <>
                  <span className="name">{conversation.cardOfOther.name}</span>
                  <span className="muted">{shortNameOf(conversation.other.link)}</span>
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function StartedChat({
  source,
  reading,
  writtenCard,
  offeredFragment,
  onRead,
  onAddCardIn,
  onDismissOfferedCardIn,
}: {
  source: ChatSource;
  reading: ChatReading;
  writtenCard: WrittenCard;
  offeredFragment: string | undefined;
  onRead: () => Promise<ChatReading>;
  onAddCardIn: (fragment: string) => Promise<RecordedContactData>;
  onDismissOfferedCardIn: (fragment: string) => boolean;
}) {
  const self = writtenCard.identity.link;
  const conversations = conversationsOf(self, reading);
  const listedConversations = [...conversations.contacts, ...conversations.others];
  const [pickedOther, setPickedOther] = useState<Link<unknown>>();
  const shownConversation = listedConversations.find(({ other }) => other.link === pickedOther);
  const sends = useSends(async ({ link }) => source.perform(sendMessage, { message: await source.readBlob(link) }));

  async function writeMessage(
    to: RecordedContactData["identity"],
    body: BlobAt<TaggedObject>,
    rowsIn: (reading: ChatReading) => readonly Pick<ChatMessageData, "message">[],
    problem: string,
  ): Promise<ChatMessageData["message"]> {
    const message = encodeObject(messageSchema, { to: await source.readBlob(to.link), body, at: Date.now() });
    const request = encodeObject(signObjectSchema, {
      identity: await source.readBlob(writtenCard.identity.link),
      object: message,
    });
    await source.writeRoot(request);
    const listedRow = await readListedRow(
      onRead,
      (reading) => {
        const signedObject = reading.signedObjects.find((signed) => signed.request.link === request.link);
        return rowsIn(reading).find((row) => row.message.link === signedObject?.signature.link);
      },
      problem,
    );
    return listedRow.message;
  }

  const giveOwnCardTo = async (to: RecordedContactData["identity"]) =>
    writeMessage(
      to,
      await source.readBlob(writtenCard.card.link),
      ({ givenCards }) => givenCards,
      "Your card was not sent. This store was asked to sign the message that carries it, and does not list it among the cards that you gave.",
    );

  async function write(to: RecordedContactData["identity"], text: string): Promise<void> {
    const message = await writeMessage(
      to,
      encodeObject(textSchema, { text }),
      ({ messages }) => messages,
      "Your message was not sent. This store was asked to sign it, and does not list it among your messages.",
    );
    void sends.start(message);
  }

  return (
    <main className="chat">
      <aside>
        <CardLink writtenCard={writtenCard} />
        {offeredFragment !== undefined && (
          <OfferedCard
            key={offeredFragment}
            onAdd={async () => {
              if (!isOfferedAtAddress(offeredFragment)) return;
              const { identity } = await onAddCardIn(offeredFragment);
              void sends.start(await giveOwnCardTo(identity));
              if (onDismissOfferedCardIn(offeredFragment)) setPickedOther(identity.link);
            }}
            onDismiss={() => onDismissOfferedCardIn(offeredFragment)}
          />
        )}
        <Peers
          label="Contacts"
          conversations={conversations.contacts}
          shownOther={shownConversation?.other.link}
          onPick={setPickedOther}
        >
          {conversations.contacts.length === 0 && (
            <p className="note">No contacts yet. Open the link of a card to add one.</p>
          )}
        </Peers>
        {conversations.others.length > 0 && (
          <Peers
            label="Others"
            conversations={conversations.others}
            shownOther={shownConversation?.other.link}
            onPick={setPickedOther}
          />
        )}
      </aside>
      {shownConversation !== undefined ? (
        <ConversationView self={self} conversation={shownConversation} sends={sends}>
          {/* why: a form for each conversation for as long as it is listed, and not one for the conversation
              that is shown, so what is typed in one and what came of writing it are kept while another is shown. */}
          {listedConversations
            .filter(({ cardOfOther }) => cardOfOther !== undefined)
            .map((conversation) => (
              <MessageForm
                key={conversation.other.link}
                isShown={conversation.other.link === shownConversation.other.link}
                onWrite={(text) => write(conversation.other, text)}
              />
            ))}
          {shownConversation.cardOfOther === undefined && (
            <p className="note">No card that this identity gave you says where to write back.</p>
          )}
        </ConversationView>
      ) : (
        listedConversations.length > 0 && (
          <p className="note">Choose a conversation to read what you wrote to each other.</p>
        )
      )}
    </main>
  );
}

function useChatReading(source: ChatSource) {
  const [reading, setReading] = useState<ChatReading>();
  const [failure, setFailure] = useState<Failure>();

  // why: one reading after another, and not each as it is asked for. A reading asked for earlier would otherwise
  // end after a later one and be shown in its place until the store has another head, and a conversation that
  // the earlier head does not list would leave the page with what is typed there.
  const endOfLastReading = useRef<Promise<void>>(Promise.resolve());
  const read = useCallback((): Promise<ChatReading> => {
    const chat = endOfLastReading.current.then(async () => {
      const chat = await readChat(source);
      setReading(chat);
      return chat;
    });
    endOfLastReading.current = chat.then(
      () => undefined,
      () => undefined,
    );
    return chat;
  }, [source]);

  useEffect(() => {
    let isShown = true;
    const readEachHead = async (): Promise<void> => {
      while (isShown) {
        const { snapshot } = await read();
        await source.readHeadOtherThan(snapshot);
      }
    };
    readEachHead().catch((error: unknown) => {
      if (isShown) setFailure({ error });
    });
    return () => {
      isShown = false;
    };
  }, [read, source]);

  return { reading, failure, read };
}

// why: by the address and not by the fragment that is shown, as the address holds the next card before
// `hashchange` tells of it, and the prompt says which card it is about by the address alone.
const isOfferedAtAddress = (offeredFragment: string): boolean => location.hash === offeredFragment;

function useOfferedFragment() {
  const [fragment, setFragment] = useState(location.hash);

  useEffect(() => {
    const showFragment = () => setFragment(location.hash);
    window.addEventListener("hashchange", showFragment);
    // why: the address may have come to hold another fragment after the page read it and before it listened.
    showFragment();
    return () => window.removeEventListener("hashchange", showFragment);
  }, []);

  function dismissOfferedCardIn(offeredFragment: string): boolean {
    if (!isOfferedAtAddress(offeredFragment)) return false;
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    setFragment("");
    return true;
  }

  return { offeredFragment: fragment.length > 1 ? fragment : undefined, dismissOfferedCardIn };
}

export function ChatView({ source, carrierOrigin }: { source: ChatSource; carrierOrigin: string }) {
  const { reading, failure, read } = useChatReading(source);
  const { offeredFragment, dismissOfferedCardIn } = useOfferedFragment();

  async function addCardIn(fragment: string): Promise<RecordedContactData> {
    const file = cardFileIn(fragment);
    const receivedBundle = (await source.perform(receiveBundleFile, { file })).result;
    const root = await receivedBundle.readLinkedBlob(receivedBundle.data.root.link);
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: `recordCard` reads the root as a card of `signatureSchema`, and refuses one of another schema.
    await source.perform(recordCard, { card: root as BlobAt<DataObject<typeof signatureSchema>> });
    return readListedRow(
      read,
      ({ contacts }) => contacts.find(({ card }) => card.link === root.link),
      "The link holds no card that the contacts of this store list.",
    );
  }

  return (
    <>
      {failure !== undefined && failureView(failure)}
      {reading === undefined ? (
        failure === undefined && <p className="note">Reading the store.</p>
      ) : reading.writtenCard === undefined ? (
        <StartForm
          carrierOrigin={carrierOrigin}
          onStart={async (name) => {
            await makeCardAtCarrier(source, carrierOrigin, name);
            await readListedRow(
              read,
              ({ writtenCard }) => writtenCard,
              "Your card was not made. This store was asked to sign it, and does not list it among its cards.",
            );
          }}
        />
      ) : (
        <StartedChat
          source={source}
          reading={reading}
          writtenCard={reading.writtenCard}
          offeredFragment={offeredFragment}
          onRead={read}
          onAddCardIn={addCardIn}
          onDismissOfferedCardIn={dismissOfferedCardIn}
        />
      )}
    </>
  );
}
