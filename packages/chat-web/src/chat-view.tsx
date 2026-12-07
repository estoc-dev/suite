import { type Client, type Growth, receiveBundleFile } from "@estoc/app";
import { type ChatMessageData, writeTextMessage } from "@estoc/chat";
import { type RecordedContactData, recordCard, sendMessage, writeMessage } from "@estoc/correspondence";
import { type Link, LinkValue } from "@estoc/object";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { cardFileIn, cardFragmentOf } from "./card-link.ts";
import { type ChatReading, readChat, type WrittenCard } from "./chat-reading.ts";
import { type Conversation, conversationsOf } from "./conversations.ts";
import { MessageTime } from "./message-time.tsx";
import { makeCardAtService } from "./start.ts";

type ChatSource = Pick<Client, "rowsOf" | "perform" | "bundleFileOf">;

type Failure = { readonly error: unknown };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const failureView = (failure: Failure): JSX.Element => (
  <p class="problem" role="alert">
    {messageOf(failure.error)}
  </p>
);

const shortNameOf = (identifier: Link<unknown>): string => `${identifier.slice(0, 15)}…`;

function createSubmission<A extends readonly unknown[]>(run: (...parameters: A) => Promise<void>) {
  const [isRunning, setIsRunning] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure>();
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

function StartForm(props: { serviceOrigin: string; onStart: (name: string) => Promise<void> }) {
  const start = createSubmission((name: string) => props.onStart(name));
  let field!: HTMLInputElement;
  return (
    <main class="start">
      <h1>Chat</h1>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const name = field.value.trim();
          if (name !== "") void start.submit(name);
        }}
      >
        <fieldset disabled={start.isRunning()}>
          <label>
            Your name
            <input ref={field} type="text" autocomplete="off" />
          </label>
          <p class="foot">
            <button type="submit">Start</button>
          </p>
        </fieldset>
        <Show when={start.failure()}>{(failure) => failureView(failure())}</Show>
      </form>
      <p class="note">
        Starting creates an identity that this browser keeps, opens a mailbox at {props.serviceOrigin} and makes a card
        of the name.
      </p>
    </main>
  );
}

function CardLink(props: { writtenCard: WrittenCard }) {
  const link = () => `${location.origin}${location.pathname}${cardFragmentOf(props.writtenCard.file)}`;
  const [isCopied, setIsCopied] = createSignal(false);
  return (
    <section class="self">
      <h1>{props.writtenCard.name}</h1>
      <p class="foot">
        <input type="text" readonly aria-label="Link of your card" value={link()} />
        <button
          type="button"
          class="quiet"
          onClick={async () => {
            await navigator.clipboard.writeText(link());
            setIsCopied(true);
          }}
        >
          {isCopied() ? "Copied" : "Copy"}
        </button>
      </p>
      <p class="note">Whoever opens the link of your card can add you to their contacts, which sends you their card.</p>
    </section>
  );
}

function OfferedCard(props: { onAdd: () => Promise<void>; onDismiss: () => void }) {
  const adding = createSubmission(() => props.onAdd());
  return (
    <section class="offer">
      <p>The link that this page was opened at holds a card.</p>
      <p class="note">Adding it sends your card to the one it is of, so that they can write to you.</p>
      <fieldset disabled={adding.isRunning()}>
        <p class="foot">
          <button type="button" onClick={() => void adding.submit()}>
            Add to contacts
          </button>
          <button type="button" class="quiet" onClick={() => props.onDismiss()}>
            Not now
          </button>
        </p>
      </fieldset>
      <Show when={adding.failure()}>{(failure) => failureView(failure())}</Show>
    </section>
  );
}

function MessageForm(props: { isShown: boolean; onWrite: (text: string) => Promise<void> }) {
  let form!: HTMLFormElement;
  let field!: HTMLTextAreaElement;
  const writing = createSubmission(async (text: string) => {
    await props.onWrite(text);
    form.reset();
  });
  return (
    <form
      ref={form}
      hidden={!props.isShown}
      onSubmit={(event) => {
        event.preventDefault();
        if (field.value.trim() !== "") void writing.submit(field.value);
      }}
    >
      {/* why: what is typed while the message is written would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={writing.isRunning()}>
        <textarea
          ref={field}
          aria-label="Message"
          rows="2"
          onKeyDown={(event) => {
            // why: while a text is composed, Enter picks what the input method offers.
            if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
            event.preventDefault();
            form.requestSubmit();
          }}
        />
        <button type="submit">Send</button>
      </fieldset>
      <Show when={writing.failure()}>{(failure) => failureView(failure())}</Show>
    </form>
  );
}

type StartedSend = "pending" | "sent" | Failure;

/**
 * why: what came of a send is kept by its message and not by the form that wrote the message, as a message
 * is also sent from the list, and the next is written while one is sent.
 */
function createSends(send: (message: ChatMessageData["message"]) => Promise<unknown>) {
  const [sendsByMessage, setSendsByMessage] = createSignal<ReadonlyMap<Link<unknown>, StartedSend>>(new Map());
  const put = (message: Link<unknown>, send: StartedSend) =>
    setSendsByMessage((held) => new Map(held).set(message, send));
  return {
    startedSendOf: (message: Link<unknown>): StartedSend | undefined => sendsByMessage().get(message),
    async start(message: ChatMessageData["message"]): Promise<void> {
      put(message.link, "pending");
      await send(message).then(
        () => put(message.link, "sent"),
        (error: unknown) => put(message.link, { error }),
      );
    },
  };
}

type Sends = ReturnType<typeof createSends>;

function SendOfMessage(props: { what: string; startedSend: StartedSend | undefined; onSend: () => void }) {
  const failure = () => (typeof props.startedSend === "object" ? props.startedSend : undefined);
  return (
    <Show when={props.startedSend !== "sent"}>
      <Show when={props.startedSend !== "pending"} fallback={<p class="note">Sending.</p>}>
        <Show when={failure()} fallback={<p class="note">No send of {props.what} is recorded.</p>}>
          {(shownFailure) => (
            <p class="problem" role="alert">
              {/* why: the mailbox may have taken a message whose `send` fails, as when its answer is lost. */}
              Whether its mailbox took the last send of {props.what} is not known: {messageOf(shownFailure().error)}
            </p>
          )}
        </Show>
        <button type="button" class="quiet" onClick={() => props.onSend()}>
          Send it
        </button>
      </Show>
    </Show>
  );
}

function ConversationView(props: {
  self: Link<unknown>;
  conversation: Conversation;
  sends: Sends;
  children: JSX.Element;
}) {
  let list!: HTMLOListElement;
  createEffect(
    () => [props.conversation.other, props.conversation.messages.length],
    () => {
      list.scrollTop = list.scrollHeight;
    },
  );
  const ownUnsentCards = () => props.conversation.ownGivenCards.filter(({ hasOutbound }) => !hasOutbound);
  return (
    <section class="conversation">
      <header class="foot" title={props.conversation.other}>
        <h2>{props.conversation.cardOfOther?.name ?? shortNameOf(props.conversation.other)}</h2>
        <Show when={props.conversation.cardOfOther !== undefined}>
          <span class="muted">{shortNameOf(props.conversation.other)}</span>
        </Show>
      </header>
      <ol ref={list} class="messages">
        <For each={props.conversation.messages} keyed={(message) => message.message.link}>
          {(message) => (
            <li class={message().from.link === props.self ? "message mine" : "message"}>
              <p class="text">{message().text}</p>
              <MessageTime at={message().at} />
              <Show when={message().from.link === props.self && !message().hasOutbound}>
                <SendOfMessage
                  what="this message"
                  startedSend={props.sends.startedSendOf(message().message.link)}
                  onSend={() => void props.sends.start(message().message)}
                />
              </Show>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.conversation.messages.length === 0}>
        <p class="note">No messages yet.</p>
      </Show>
      <Show when={ownUnsentCards().length > 0}>
        <ul class="given-cards">
          <For each={ownUnsentCards()} keyed={(given) => given.message.link}>
            {(given) => (
              <li>
                <SendOfMessage
                  what="your card"
                  startedSend={props.sends.startedSendOf(given().message.link)}
                  onSend={() => void props.sends.start(given().message)}
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
      {props.children}
    </section>
  );
}

function Peers(props: {
  label: string;
  conversations: readonly Conversation[];
  shown: Link<unknown> | undefined;
  onPick: (other: Link<unknown>) => void;
  children?: JSX.Element;
}) {
  return (
    <nav aria-label={props.label}>
      <h2>{props.label}</h2>
      {props.children}
      <ul>
        <For each={props.conversations} keyed={(conversation) => conversation.other}>
          {(conversation) => (
            <li>
              <button
                type="button"
                class="peer"
                title={conversation().other}
                aria-current={conversation().other === props.shown ? "true" : undefined}
                onClick={() => props.onPick(conversation().other)}
              >
                <Show when={conversation().cardOfOther} fallback={shortNameOf(conversation().other)}>
                  {(card) => (
                    <>
                      <span class="name">{card().name}</span>
                      <span class="muted">{shortNameOf(conversation().other)}</span>
                    </>
                  )}
                </Show>
              </button>
            </li>
          )}
        </For>
      </ul>
    </nav>
  );
}

function StartedChat(props: {
  source: ChatSource;
  reading: ChatReading;
  writtenCard: WrittenCard;
  offeredFragment: string | undefined;
  onAddCardIn: (fragment: string) => Promise<RecordedContactData>;
  onDismissOfferedCardIn: (fragment: string) => boolean;
}) {
  const self = () => props.writtenCard.identifier.link;
  const conversations = createMemo(() => conversationsOf(self(), props.reading));
  const listedConversations = createMemo(() => [...conversations().contacts, ...conversations().others]);
  const [pickedOther, setPickedOther] = createSignal<Link<unknown>>();
  const shownConversation = createMemo(() => {
    const picked = pickedOther();
    if (picked === undefined) return conversations().contacts[0];
    return listedConversations().find(({ other }) => other === picked);
  });
  const sends = createSends((message) => props.source.perform(sendMessage, { message }));

  async function giveOwnCardTo(to: RecordedContactData["identifier"]) {
    const request = { actor: props.writtenCard.signedIdentity, to, body: props.writtenCard.card };
    return (await props.source.perform(writeMessage, request)).result.data.message;
  }

  async function write(conversation: Conversation, text: string): Promise<void> {
    const to = new LinkValue(conversation.other);
    // why: the card is sent before the text is written, as the other may hold no card of this identity, and
    // a text that came first would show there with no name and nowhere to write back.
    if (conversation.ownGivenCards.length === 0) await sends.start(await giveOwnCardTo(to));
    const request = { actor: props.writtenCard.signedIdentity, to, text };
    const { message } = (await props.source.perform(writeTextMessage, request)).result.data;
    void sends.start(message);
  }

  return (
    <main class="chat">
      <aside>
        <CardLink writtenCard={props.writtenCard} />
        <Show when={props.offeredFragment} keyed>
          {(offeredFragment) => (
            <OfferedCard
              onAdd={async () => {
                const { identifier } = await props.onAddCardIn(offeredFragment);
                void sends.start(await giveOwnCardTo(identifier));
                if (props.onDismissOfferedCardIn(offeredFragment)) setPickedOther(identifier.link);
              }}
              onDismiss={() => props.onDismissOfferedCardIn(offeredFragment)}
            />
          )}
        </Show>
        <Peers
          label="Contacts"
          conversations={conversations().contacts}
          shown={shownConversation()?.other}
          onPick={setPickedOther}
        >
          <Show when={conversations().contacts.length === 0}>
            <p class="note">No contacts yet. Open the link of a card to add one.</p>
          </Show>
        </Peers>
        <Show when={conversations().others.length > 0}>
          <Peers
            label="Others"
            conversations={conversations().others}
            shown={shownConversation()?.other}
            onPick={setPickedOther}
          />
        </Show>
      </aside>
      <Show
        when={shownConversation()}
        fallback={<p class="note">Pick a contact to read what you wrote to each other.</p>}
      >
        {(shown) => (
          <ConversationView self={self()} conversation={shown()} sends={sends}>
            {/* why: a form for each conversation for as long as it is listed, and not one for the conversation
                that is shown, so what is typed in one and what came of writing it are kept while another is shown. */}
            <For
              each={listedConversations().filter(({ cardOfOther }) => cardOfOther !== undefined)}
              keyed={(conversation) => conversation.other}
            >
              {(conversation) => (
                <MessageForm
                  isShown={conversation().other === shown().other}
                  onWrite={(text) => write(conversation(), text)}
                />
              )}
            </For>
            <Show
              when={shown().cardOfOther !== undefined}
              fallback={<p class="note">No card that this identity gave you says where to write back.</p>}
            >
              <Show when={shown().ownGivenCards.length === 0}>
                <p class="note">What you write here is sent after your card, which says where to write to you.</p>
              </Show>
            </Show>
          </ConversationView>
        )}
      </Show>
    </main>
  );
}

export function ChatView(props: { source: ChatSource; growth: Pick<Growth, "blobCountPast">; serviceOrigin: string }) {
  const [reading, setReading] = createSignal<ChatReading>();
  const [failure, setFailure] = createSignal<Failure>();
  const [fragment, setFragment] = createSignal(location.hash);

  // why: readings overlap, as adding a card reads while the store is read as it grows, and the one that
  // ends last may be of the earlier store.
  async function read(): Promise<ChatReading> {
    const chat = await readChat(props.source);
    setReading((shown) => (shown !== undefined && shown.blobCount > chat.blobCount ? shown : chat));
    return chat;
  }

  let isShown = true;
  const showFragment = () => setFragment(location.hash);
  window.addEventListener("hashchange", showFragment);
  onCleanup(() => {
    isShown = false;
    window.removeEventListener("hashchange", showFragment);
  });

  async function readAsStoreGrows(): Promise<void> {
    let { blobCount } = await read();
    while (isShown) {
      await props.growth.blobCountPast(blobCount);
      ({ blobCount } = await read());
    }
  }
  readAsStoreGrows().catch((error: unknown) => {
    if (isShown) setFailure({ error });
  });

  // why: by the address and not by the fragment that is shown, as the address holds another card before
  // `hashchange` tells of it, and that card is still to be answered.
  function dismissOfferedCardIn(offeredFragment: string): boolean {
    if (location.hash !== offeredFragment) return false;
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    setFragment("");
    return true;
  }

  async function addCardIn(offeredFragment: string): Promise<RecordedContactData> {
    const file = cardFileIn(offeredFragment);
    const { root } = (await props.source.perform(receiveBundleFile, { file })).result.data;
    await props.source.perform(recordCard, { card: root });
    const contact = (await read()).contacts.find(({ card }) => card.link === root.link);
    if (contact === undefined) throw new Error("The link holds no card that the contacts of this store list.");
    return contact;
  }

  return (
    <>
      <Show when={failure()}>{(shownFailure) => failureView(shownFailure())}</Show>
      <Show
        when={reading()}
        fallback={
          <Show when={failure() === undefined}>
            <p class="note">Reading the store.</p>
          </Show>
        }
      >
        {(chat) => (
          <Show
            when={chat().writtenCard}
            fallback={
              <StartForm
                serviceOrigin={props.serviceOrigin}
                onStart={async (name) => {
                  await makeCardAtService(props.source, props.serviceOrigin, name);
                  await read();
                }}
              />
            }
          >
            {(writtenCard) => (
              <StartedChat
                source={props.source}
                reading={chat()}
                writtenCard={writtenCard()}
                offeredFragment={fragment().length > 1 ? fragment() : undefined}
                onAddCardIn={addCardIn}
                onDismissOfferedCardIn={dismissOfferedCardIn}
              />
            )}
          </Show>
        )}
      </Show>
    </>
  );
}
