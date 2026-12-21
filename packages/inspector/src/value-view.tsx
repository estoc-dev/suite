import { type Field, isValueList, isValueMap, itemsOf, Reference, type Value } from "@estoc/object";
import { bytesToHex } from "@noble/hashes/utils.js";
import { LinkView } from "./link-view.tsx";
import { meaningOf } from "./meaning.ts";
import { quantityOf } from "./text.ts";

export function ValueView({ value, type }: { value: Value | undefined; type?: Field | undefined }) {
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  if (value instanceof Reference)
    return (
      <span className="address" title={value.link}>
        <LinkView link={value.link} />
      </span>
    );
  if (value instanceof Uint8Array)
    return (
      <span>
        <span className="muted">{quantityOf(value.length, "byte", "bytes")} </span>
        <span className="mono bytes">{bytesToHex(value)}</span>
      </span>
    );
  if (isValueList(value)) {
    const itemType = type && itemsOf(type);
    return (
      <ul className="items">
        {value.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: an array may hold an item twice, and the items of a value are shown in its order and not moved.
          <li key={index}>
            <ValueView value={item} type={itemType} />
          </li>
        ))}
      </ul>
    );
  }
  if (isValueMap(value))
    return <span className="muted">map · {quantityOf(Object.keys(value).length, "member", "members")}</span>;
  return meaningOf(value, type) ?? <span className="mono">{String(value)}</span>;
}
