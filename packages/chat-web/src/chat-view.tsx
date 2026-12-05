import { type Client, type Growth, receiveBundleFile } from "@estoc/app";
import { type ChatMessageData, writeTextMessage } from "@estoc/chat";
import { type RecordedContactData, recordCard } from "@estoc/correspondence";
import { send } from "@estoc/mailbox";
import type { Link } from "@estoc/object";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { cardFileIn, cardFragmentOf } from "./card-link.ts";
import { type ChatReading, readChat, type WrittenCard } from "./chat-reading.ts";
import { conversationsOf } from "./conversations.ts";
import { makeCardAtService } from "./start.ts";

type ChatSource = Pick<Client, "rowsOf" | "perform" | "bundleFileOf" | "get">;

type Failure = { readonly error: unknown };

type Selection = { readonly card: Link<unknown> } | { readonly stranger: Link<unknown> };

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
      <p class="note">Whoever opens the link of your card can add you to their contacts.</p>
    </section>
  );
}

function OfferedCard(props: { onAdd: () => Promise<void>; onDismiss: () => void }) {
  const adding = createSubmission(() => props.onAdd());
  return (
    <section class="offer">
      <p>The link that this page was opened at holds a card.</p>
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

function MessageForm(props: { onSay: (text: string, onWritten: () => void) => Promise<void> }) {
  let form!: HTMLFormElement;
  let field!: HTMLTextAreaElement;
  const saying = createSubmission((text: string) => props.onSay(text, () => form.reset()));
  return (
    <form
      ref={form}
      onSubmit={(event) => {
        event.preventDefault();
        if (field.value.trim() !== "") void saying.submit(field.value);
      }}
    >
      {/* why: what is typed while the message is written would be lost as the form is emptied, so nothing is typed then. */}
      <fieldset disabled={saying.isRunning()}>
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
      <Show when={saying.failure()}>{(failure) => failureView(failure())}</Show>
    </form>
  );
}

function Conversation(props: {
  self: Link<unknown>;
  title: string;
  messages: readonly ChatMessageData[];
  onSay: ((text: string, onWritten: () => void) => Promise<void>) | undefined;
}) {
  let list!: HTMLOListElement;
  createEffect(
    () => [props.title, props.messages.length],
    () => {
      list.scrollTop = list.scrollHeight;
    },
  );
  return (
    <section class="conversation">
      <h2>{props.title}</h2>
      <ol ref={list} class="messages">
        <For each={props.messages} keyed={(message) => message.message.link}>
          {(message) => (
            <li class={message().from.link === props.self ? "message mine" : "message"}>
              <p class="text">{message().text}</p>
              <time class="muted" datetime={new Date(message().at).toISOString()}>
                {new Date(message().at).toLocaleString()}
              </time>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.messages.length === 0}>
        <p class="note">No messages yet.</p>
      </Show>
      <Show
        when={props.onSay}
        fallback={<p class="note">No contact of yours is of this identity, so there is no card to write to.</p>}
      >
        {(onSay) => <MessageForm onSay={onSay()} />}
      </Show>
    </section>
  );
}

function StartedChat(props: {
  source: ChatSource;
  reading: ChatReading;
  writtenCard: WrittenCard;
  hasOfferedCard: boolean;
  onAddOfferedCard: () => Promise<Link<unknown>>;
  onDismissOfferedCard: () => void;
  onRead: () => Promise<unknown>;
}) {
  const self = () => props.writtenCard.identifier.link;
  const conversations = createMemo(() => conversationsOf(self(), props.reading.messages));
  const [selection, setSelection] = createSignal<Selection>();
  const shownContact = createMemo((): RecordedContactData | undefined => {
    const selected = selection();
    if (selected === undefined) return props.reading.contacts[0];
    return "card" in selected ? props.reading.contacts.find(({ card }) => card.link === selected.card) : undefined;
  });
  const shownStranger = createMemo(() => {
    const selected = selection();
    return selected !== undefined && "stranger" in selected ? selected.stranger : undefined;
  });
  const shownConversation = createMemo(() => {
    const contact = shownContact();
    const other = contact?.identifier.link ?? shownStranger();
    if (other === undefined) return undefined;
    return {
      title: contact?.name ?? shortNameOf(other),
      messages: conversations().messagesWith.get(other) ?? [],
      onSay: contact === undefined ? undefined : (text: string, onWritten: () => void) => say(contact, text, onWritten),
    };
  });

  // why: the message is written before it is sent, so the form is emptied and the message shown once it
  // is written, whether or not the mailbox of the card then takes it.
  async function say(contact: RecordedContactData, text: string, onWritten: () => void): Promise<void> {
    const request = { actor: props.writtenCard.signedIdentity, card: contact.card, text };
    const { message, mailbox } = (await props.source.perform(writeTextMessage, request)).result.data;
    onWritten();
    await props.onRead();
    await props.source.perform(send, { root: message, mailbox }).catch((error: unknown) => {
      throw new Error(`The message is written and was not sent: ${messageOf(error)}`);
    });
  }

  return (
    <main class="chat">
      <aside>
        <CardLink writtenCard={props.writtenCard} />
        <Show when={props.hasOfferedCard}>
          <OfferedCard
            onAdd={async () => {
              setSelection({ card: await props.onAddOfferedCard() });
            }}
            onDismiss={props.onDismissOfferedCard}
          />
        </Show>
        <nav aria-label="Contacts">
          <h2>Contacts</h2>
          <Show when={props.reading.contacts.length === 0}>
            <p class="note">No contacts yet. Open the link of a card to add one.</p>
          </Show>
          <ul>
            <For each={props.reading.contacts} keyed={(contact) => contact.card.link}>
              {(contact) => (
                <li>
                  <button
                    type="button"
                    class="peer"
                    aria-current={contact().card.link === shownContact()?.card.link ? "true" : undefined}
                    onClick={() => setSelection({ card: contact().card.link })}
                  >
                    {contact().name}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </nav>
        <Show when={conversations().strangers.length > 0}>
          <nav aria-label="Others">
            <h2>Others</h2>
            <ul>
              <For each={conversations().strangers}>
                {(stranger) => (
                  <li>
                    <button
                      type="button"
                      class="peer"
                      aria-current={stranger === shownStranger() ? "true" : undefined}
                      onClick={() => setSelection({ stranger })}
                    >
                      {shortNameOf(stranger)}
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </nav>
        </Show>
      </aside>
      <Show
        when={shownConversation()}
        fallback={<p class="note">Pick a contact to read what you wrote to each other.</p>}
      >
        {(shown) => (
          <Conversation self={self()} title={shown().title} messages={shown().messages} onSay={shown().onSay} />
        )}
      </Show>
    </main>
  );
}

export function ChatView(props: { source: ChatSource; growth: Pick<Growth, "blobCountPast">; serviceOrigin: string }) {
  const [reading, setReading] = createSignal<ChatReading>();
  const [failure, setFailure] = createSignal<Failure>();
  const [fragment, setFragment] = createSignal(location.hash);

  // why: a reading that ends after one of a later store is not shown, as one starts after each action
  // of the page and after each time the store is told to have grown.
  async function read(): Promise<number> {
    const chat = await readChat(props.source);
    setReading((shown) => (shown !== undefined && shown.blobCount > chat.blobCount ? shown : chat));
    return chat.blobCount;
  }

  let isShown = true;
  const showFragment = () => setFragment(location.hash);
  window.addEventListener("hashchange", showFragment);
  onCleanup(() => {
    isShown = false;
    window.removeEventListener("hashchange", showFragment);
  });

  async function readAsStoreGrows(): Promise<void> {
    let blobCount = await read();
    while (isShown) {
      await props.growth.blobCountPast(blobCount);
      blobCount = await read();
    }
  }
  readAsStoreGrows().catch((error: unknown) => {
    if (isShown) setFailure({ error });
  });

  function dismissOfferedCard(): void {
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    setFragment("");
  }

  async function addOfferedCard(): Promise<Link<unknown>> {
    const { root } = (await props.source.perform(receiveBundleFile, { file: cardFileIn(fragment()) })).result.data;
    await props.source.perform(recordCard, { card: root });
    await read();
    dismissOfferedCard();
    return root.link;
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
                hasOfferedCard={fragment().length > 1}
                onAddOfferedCard={addOfferedCard}
                onDismissOfferedCard={dismissOfferedCard}
                onRead={read}
              />
            )}
          </Show>
        )}
      </Show>
    </>
  );
}
