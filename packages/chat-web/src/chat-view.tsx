import { type Failure, lastValueOf, type PageState, Submission } from "@estoc/app";
import type { MessageSend } from "@estoc/chat";
import type { Link } from "@estoc/object";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { cardFileIn, cardFragmentOf } from "./card-link.ts";
import type { ChatPage } from "./chat-page.ts";
import type { ChatReading, WrittenCard } from "./chat-reading.ts";
import { type Conversation, conversationsOf } from "./conversations.ts";
import { MessageTime } from "./message-time.tsx";

const useCurrent = <T,>(state: PageState<T>): T => useSyncExternalStore(state.subscribe, () => state.current);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const failureView = (failure: Failure): ReactNode => (
  <p className="problem" role="alert">
    {messageOf(failure.error)}
  </p>
);

const shortNameOf = (identity: Link<unknown>): string => `${identity.slice(0, 15)}…`;

function useSubmission() {
  const [submission] = useState(() => new Submission());
  return { ...useCurrent(submission), run: (task: () => Promise<void>) => void submission.run(task) };
}

function StartForm({ carrierOrigin, onStart }: { carrierOrigin: string; onStart: (name: string) => Promise<void> }) {
  const submission = useSubmission();
  const field = useRef<HTMLInputElement>(null);
  return (
    <main className="start">
      <h1>Chat</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
          const name = field.current!.value.trim();
          if (name !== "") submission.run(() => onStart(name));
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
  const submission = useSubmission();
  return (
    <section className="offer">
      <p>The link that this page was opened at holds a card.</p>
      <p className="note">Adding it sends your card to the one it is of, so that they can write to you.</p>
      <fieldset disabled={submission.isRunning}>
        <p className="foot">
          <button type="button" onClick={() => submission.run(onAdd)}>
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
  const submission = useSubmission();
  return (
    <form
      hidden={!isShown}
      onSubmit={(event) => {
        event.preventDefault();
        // why: an event names the form only while it is dispatched.
        const form = event.currentTarget;
        // biome-ignore lint/style/noNonNullAssertion: the field is in the form that is submitted.
        const text = field.current!.value;
        if (text.trim() === "") return;
        submission.run(async () => {
          await onWrite(text);
          form.reset();
        });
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

function problemOfSend(
  what: string,
  send: Extract<MessageSend, { kind: "refused" | "unknown" | "unrecorded" }>,
): string {
  switch (send.kind) {
    case "refused":
      return `Its mailbox did not take a send of ${what}: ${send.problem}`;
    case "unknown":
      return `Whether its mailbox took a send of ${what} is not known: ${send.problem}`;
    case "unrecorded":
      return `What came of a send of ${what} was not recorded. Load the page again to send it again: ${messageOf(send.failure.error)}`;
  }
}

function SendOfMessage({ what, send, onSendAgain }: { what: string; send: MessageSend; onSendAgain: () => void }) {
  if (send.kind === "accepted") return null;
  if (send.kind === "sending") return <p className="note">Sending.</p>;
  return (
    <div className="unsent">
      {send.kind === "notSent" ? (
        <p className="note">No send of {what} is recorded.</p>
      ) : (
        <p className="problem" role="alert">
          {problemOfSend(what, send)}
        </p>
      )}
      {send.kind !== "unrecorded" && (
        <>
          {send.failure !== undefined && failureView(send.failure)}
          <button type="button" className="quiet" onClick={onSendAgain}>
            Send it
          </button>
        </>
      )}
    </div>
  );
}

function ConversationView({
  self,
  conversation,
  sends,
  onSendAgain,
  children,
}: {
  self: Link<unknown>;
  conversation: Conversation;
  sends: ReadonlyMap<Link<unknown>, MessageSend>;
  onSendAgain: (message: Link<unknown>) => void;
  children: ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  // why: the list is scrolled before the browser paints it, so that it is not shown where it was first.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list goes to its last message as it comes to show another conversation or another message, and stays where it was scrolled to otherwise.
  useLayoutEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [conversation.other.link, conversation.messages.length]);
  const unacceptedCards = conversation.ownGivenCards.flatMap(({ message }) => {
    const send = sends.get(message.link);
    return send === undefined || send.kind === "accepted" ? [] : [{ message: message.link, send }];
  });
  return (
    <section className="conversation">
      <header className="foot" title={conversation.other.link}>
        <h2>{conversation.cardOfOther?.name ?? shortNameOf(conversation.other.link)}</h2>
        {conversation.cardOfOther !== undefined && (
          <span className="muted">{shortNameOf(conversation.other.link)}</span>
        )}
      </header>
      <ol ref={list} className="messages">
        {conversation.messages.map((message) => {
          const send = message.from.link === self ? sends.get(message.message.link) : undefined;
          return (
            <li key={message.message.link} className={message.from.link === self ? "message mine" : "message"}>
              <p className="text">{message.text}</p>
              <MessageTime at={message.at} />
              {send !== undefined && (
                <SendOfMessage what="this message" send={send} onSendAgain={() => onSendAgain(message.message.link)} />
              )}
            </li>
          );
        })}
      </ol>
      {conversation.messages.length === 0 && <p className="note">No messages yet.</p>}
      {unacceptedCards.length > 0 && (
        <ul className="given-cards">
          {unacceptedCards.map(({ message, send }) => (
            <li key={message}>
              <SendOfMessage what="your card" send={send} onSendAgain={() => onSendAgain(message)} />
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
  page,
  reading,
  writtenCard,
  offeredFragment,
  onDismissOfferedCardIn,
}: {
  page: ChatPage;
  reading: ChatReading;
  writtenCard: WrittenCard;
  offeredFragment: string | undefined;
  onDismissOfferedCardIn: (fragment: string) => boolean;
}) {
  const self = writtenCard.identity.link;
  const sends = useCurrent(page.sends);
  const conversations = conversationsOf(self, reading);
  const listedConversations = [...conversations.contacts, ...conversations.others];
  const [pickedOther, setPickedOther] = useState<Link<unknown>>();
  const shownConversation = listedConversations.find(({ other }) => other.link === pickedOther);

  return (
    <main className="chat">
      <aside>
        <CardLink writtenCard={writtenCard} />
        {offeredFragment !== undefined && (
          <OfferedCard
            key={offeredFragment}
            onAdd={async () => {
              if (!isOfferedAtAddress(offeredFragment)) return;
              const { identity } = await page.addContact(cardFileIn(offeredFragment));
              await page.giveCard(writtenCard, identity);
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
        <ConversationView
          self={self}
          conversation={shownConversation}
          sends={sends}
          onSendAgain={(message) => page.sends.sendAgain(message)}
        >
          {/* why: a form for each conversation for as long as it is listed, and not one for the conversation
              that is shown, so what is typed in one and what came of writing it are kept while another is shown. */}
          {listedConversations
            .filter(({ cardOfOther }) => cardOfOther !== undefined)
            .map((conversation) => (
              <MessageForm
                key={conversation.other.link}
                isShown={conversation.other.link === shownConversation.other.link}
                onWrite={(text) => page.sendText(writtenCard, conversation.other, text)}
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

export function ChatView({ page, carrierOrigin }: { page: ChatPage; carrierOrigin: string }) {
  const readingState = useCurrent(page.reading);
  const { offeredFragment, dismissOfferedCardIn } = useOfferedFragment();
  const reading = lastValueOf(readingState);
  return (
    <>
      {readingState.kind === "failed" && (
        <>
          {failureView(readingState.failure)}
          <p className="foot">
            <button type="button" className="quiet" onClick={() => void page.reading.readAgain()}>
              Read again
            </button>
          </p>
        </>
      )}
      {reading === undefined ? (
        readingState.kind === "unread" && <p className="note">Reading the store.</p>
      ) : reading.writtenCard === undefined ? (
        <StartForm carrierOrigin={carrierOrigin} onStart={(name) => page.start(carrierOrigin, name)} />
      ) : (
        <StartedChat
          page={page}
          reading={reading}
          writtenCard={reading.writtenCard}
          offeredFragment={offeredFragment}
          onDismissOfferedCardIn={dismissOfferedCardIn}
        />
      )}
    </>
  );
}
