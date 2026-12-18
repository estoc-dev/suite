/** why: `at` is what the one who wrote signed, and may be a time that a `Date` does not hold. */
export function MessageTime({ at }: { at: number }) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return <span className="muted">{at}</span>;
  return (
    <time className="muted" dateTime={date.toISOString()}>
      {date.toLocaleString()}
    </time>
  );
}
