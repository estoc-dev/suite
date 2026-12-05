import { Show } from "solid-js";

/** why: `at` is what the one who wrote signed, and may be a time that a `Date` does not hold. */
export function MessageTime(props: { at: number }) {
  const date = () => new Date(props.at);
  return (
    <Show when={!Number.isNaN(date().getTime())} fallback={<span class="muted">{props.at}</span>}>
      <time class="muted" datetime={date().toISOString()}>
        {date().toLocaleString()}
      </time>
    </Show>
  );
}
