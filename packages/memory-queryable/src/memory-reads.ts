import { type Closed, Collection, readClosedCollection } from "@estoc/collection";
import {
  type Blob,
  Closure,
  checkObject,
  type DataObject,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  isValueList,
  type Link,
  LinkValue,
  memberOf,
  readBlob,
  readReachedBlobs,
  type SchemaObject,
  Scope,
  TaggedObject,
} from "@estoc/object";
import {
  Bound,
  FunctionTable,
  type InputReads,
  joinedRowSchema,
  leftJoinedRowSchema,
  linkSchema,
  type MemberOf,
  type MemberType,
  orderedRowSchema,
  type Query,
  type RowQuery,
  RowType,
  readInputsOf,
  refusalOfGroupRead,
  requireEachGroupGiven,
  requireFunctionsHeld,
  type TakenField,
  unnestedRowSchema,
} from "@estoc/query";
import { compareValues, holdSame } from "./value-order.ts";

type Row = DataObject<SchemaObject>;
type FieldValue = DataOf<SchemaObject>[string];
type FieldValueWithTargets = DataWithTargetsOf<SchemaObject>[string];

type MembersSettled = ReadonlyMap<Link<unknown>, Collection<Blob>>;

const valueAt = (row: Row, field: string): FieldValue | undefined => memberOf(row.data, field);

/**
 * - why: reads the members it is given and no store, so what a query gives is told of its input alone, and the
 *   members one query gives are the input of another.
 * - must: the caller keeps the input readable while a query is read, and for as long as links are followed from
 *   the members given, the collection given is split, or it is the input of another query.
 */
export class MemoryReads implements InputReads {
  readonly #input: Closed<Collection<Blob>>;
  readonly #functions: FunctionTable;

  constructor(input: Closed<Collection<Blob>>, functions: FunctionTable = new FunctionTable([])) {
    this.#input = input;
    this.#functions = functions;
  }

  bind<Q extends Query>(query: Q): Bound<Q> {
    requireEachGroupGiven(query);
    requireFunctionsHeld(query, this.#functions);
    const readRoots = async () => {
      const inputsRead = await readInputsOf(query, this.#input);
      const membersSettled = new Map(inputsRead.map(({ input, members }) => [input.node.object.link, members]));
      const members = await this.#membersOf(query, membersSettled);
      // why: the blobs read, and not the input that they were read of, which may read them all again for each link.
      const inputBlobs = await this.#input.readBlobs();
      const inputScope = new Scope(async (link) => inputBlobs.get(link));
      const scope = await inputScope.readExtended(await readBlobsBesideInput(members, inputBlobs));
      // why: each member is read of the one scope, and not given with the scope it was made on, so the members of
      // one read give one another and what each links to.
      return new Collection(
        await Array.fromAsync(members, async (member) =>
          query.memberType.parseMember(await readBlob(member.link, scope)),
        ),
      );
    };
    return new Bound(query, { readRoots, readRootCount: async () => (await readRoots()).size });
  }

  async #membersOf<C extends Query>(query: C, membersSettled: MembersSettled): Promise<Collection<MemberOf<C>>> {
    const members = new Collection(await this.#membersGivenBy(query, membersSettled));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the members that the node of a query gives are of the class of the query, which tells their type.
    return members as Collection<MemberOf<C>>;
  }

  async #rowsOf(rows: RowQuery<SchemaObject>, membersSettled: MembersSettled): Promise<Row[]> {
    return [...(await this.#membersOf(rows, membersSettled))];
  }

  async #membersGivenBy(query: Query, membersSettled: MembersSettled): Promise<Iterable<Blob>> {
    const { node } = query;
    switch (node.of) {
      case "input": {
        const members = membersSettled.get(node.object.link);
        if (members === undefined) throw new Error("an input is read before the query that is declared of it");
        return members;
      }
      case "closureOf": {
        const members = await readClosedCollection(await this.#membersOf(node.collection, membersSettled));
        return members.readBlobs();
      }
      case "membersOf": {
        const given: Blob[] = [];
        for (const member of await this.#membersOf(node.collection, membersSettled))
          given.push(...(await node.memberFunction.membersGivenOf(member)));
        return given;
      }
      case "rowsOfFunction": {
        const namedFunction = this.#functions.functionNamed(node.name, node.rowSchema);
        const given: Blob[] = [];
        for (const member of await this.#membersOf(node.collection, membersSettled)) {
          const object = checkObject(member);
          if (object instanceof TaggedObject)
            given.push(...(await namedFunction.rowsGivenOf(await Closure.readFrom(object))));
        }
        return given;
      }
      case "linkRows":
        return Array.from(await this.#membersOf(node.collection, membersSettled), (member) =>
          encodeObject(linkSchema(), { link: member }),
        );
      case "membersLinkedAt": {
        const linked: Blob[] = [];
        for (const row of await this.#rowsOf(node.rows, membersSettled)) {
          const value = valueAt(row, node.field);
          if (value instanceof LinkValue)
            linked.push(node.memberType.parseMember(await row.readLinkedBlob(value.link)));
        }
        return linked;
      }
      case "rowsUnion": {
        const united: Blob[] = [];
        for (const rows of node.rows) united.push(...(await this.#membersOf(rows, membersSettled)));
        return united;
      }
      case "rowsOfEachGroup": {
        const { grouping, membersGiven } = node;
        const { rows, field, object } = grouping.node;
        const groups = Map.groupBy(await this.#rowsOf(rows, membersSettled), (row) => {
          const key = valueAt(row, field);
          return key instanceof LinkValue ? key.link : key;
        });
        const given: Blob[] = [];
        for (const rowsOfGroup of groups.values()) {
          const settledWithin = new Map([...membersSettled, [object.link, new Collection(rowsOfGroup)]]);
          given.push(...(await this.#membersOf(membersGiven, settledWithin)));
        }
        return given;
      }
      case "rowsOfGroup": {
        const rowsOfGroup = membersSettled.get(node.grouping.node.object.link);
        if (rowsOfGroup === undefined) throw refusalOfGroupRead(node.grouping);
        return rowsOfGroup;
      }
      case "rowsTaking": {
        const taken: Blob[] = [];
        for (const row of await this.#rowsOf(node.rows, membersSettled)) {
          const data: { [rowField: string]: FieldValueWithTargets } = {};
          for (const takenField of node.taken) {
            const value = await valueTakenOf(row, node.rows.node.memberType, takenField);
            if (value !== undefined) data[takenField.object.data.rowField] = value;
          }
          taken.push(encodeObject(node.rowSchema, data));
        }
        return taken;
      }
      case "rowsJoinedAt": {
        const right = await this.#membersOf(node.right, membersSettled);
        return (await this.#rowsOf(node.left, membersSettled)).flatMap((row) => {
          const value = valueAt(row, node.field);
          const linked = value instanceof LinkValue ? right.get(value.link) : undefined;
          return linked === undefined ? [] : [encodeObject(joinedRowSchema(), { left: row, right: linked })];
        });
      }
      case "rowsJoinedAtLinksOf":
      case "rowsJoinedAtClosureOf": {
        const joined: Blob[] = [];
        for (const row of await this.#rowsOf(node.left, membersSettled)) {
          const value = valueAt(row, node.field);
          const linked = value instanceof LinkValue ? checkObject(await row.readLinkedBlob(value.link)) : undefined;
          if (!(linked instanceof TaggedObject)) continue;
          const reached =
            node.of === "rowsJoinedAtClosureOf"
              ? (await Closure.readFrom(linked)).blobs.values()
              : await Array.fromAsync(new Set(linked.links), (link) => linked.readLinkedBlob(link));
          for (const each of reached) joined.push(encodeObject(joinedRowSchema(), { left: row, right: each }));
        }
        return joined;
      }
      case "rowsJoinedWhere": {
        const right = await this.#rowsOf(node.right, membersSettled);
        return (await this.#rowsOf(node.left, membersSettled)).flatMap((row) =>
          rowsHoldingSame(row, right, node.same).map((other) =>
            encodeObject(joinedRowSchema(), { left: row, right: other }),
          ),
        );
      }
      case "rowsLeftJoinedWhere": {
        const right = await this.#rowsOf(node.right, membersSettled);
        return (await this.#rowsOf(node.left, membersSettled)).flatMap((row) => {
          const others = rowsHoldingSame(row, right, node.same);
          if (others.length === 0) return [encodeObject(leftJoinedRowSchema(), { left: row })];
          return others.map((other) => encodeObject(leftJoinedRowSchema(), { left: row, right: other }));
        });
      }
      case "rowsOrderedBy": {
        const { rows, by } = node;
        const fieldsInBy = by.map(({ object }) => object.data.field);
        // why: rows that hold the same under each field of `by` go by their other fields, and rows of one schema
        // that hold the same under every field are one row, so the order is one whatever order the rows came in.
        const fields = [
          ...by.map(({ of, object }) => ({ field: object.data.field, sign: of === "descending" ? -1 : 1 })),
          ...Object.keys(rows.rowSchema.fields)
            .filter((field) => !fieldsInBy.includes(field))
            .map((field) => ({ field, sign: 1 })),
        ];
        const inOrder = (await this.#rowsOf(rows, membersSettled)).toSorted((one, other) => {
          for (const { field, sign } of fields) {
            const compared = compareValues(valueAt(one, field), valueAt(other, field));
            if (compared !== 0) return sign * compared;
          }
          return 0;
        });
        return inOrder.map((row, index) => encodeObject(orderedRowSchema(), { index, row }));
      }
      case "rowsUnnestedAt": {
        const unnested: Blob[] = [];
        for (const row of await this.#rowsOf(node.rows, membersSettled)) {
          const items = valueAt(row, node.field);
          if (items === undefined || !isValueList(items)) continue;
          for (const [index, item] of items.entries())
            if (item instanceof LinkValue)
              unnested.push(
                encodeObject(unnestedRowSchema(), { row, index, item: await row.readLinkedBlob(item.link) }),
              );
        }
        return unnested;
      }
      case "rowsWhere":
        return (await this.#rowsOf(node.rows, membersSettled)).filter((row) => {
          const value = valueAt(row, node.field);
          return (value instanceof LinkValue ? value.link : value) === node.comparedValue;
        });
      case "rowsWithin":
        return (await this.#rowsOf(node.rows, membersSettled)).filter((row) => {
          const value = valueAt(row, node.field);
          return typeof value === "number" && value >= node.start && value < node.end;
        });
      case "rowsAtMost":
        return (await this.#rowsOf(node.rows, membersSettled)).filter((row) => {
          const [value, bound] = [valueAt(row, node.field), valueAt(row, node.boundField)];
          return value !== undefined && bound !== undefined && compareValues(value, bound) <= 0;
        });
      case "rowsLacking":
        return (await this.#rowsOf(node.rows, membersSettled)).filter((row) => valueAt(row, node.field) === undefined);
    }
  }
}

async function readBlobsBesideInput(members: Iterable<Blob>, inputBlobs: Collection<Blob>): Promise<Blob[]> {
  const isOfInput = (link: Link<unknown>) => inputBlobs.get(link) !== undefined;
  const blobsBesideInput: Blob[] = [];
  for (const member of members) {
    if (isOfInput(member.link)) continue;
    const object = checkObject(member);
    blobsBesideInput.push(...(object instanceof TaggedObject ? await readReachedBlobs(object, isOfInput) : [member]));
  }
  return blobsBesideInput;
}

function rowsHoldingSame(
  row: Row,
  others: readonly Row[],
  same: readonly { readonly data: { readonly field: string; readonly rightField: string } }[],
): Row[] {
  return others.filter((other) =>
    same.every(({ data }) => holdSame(valueAt(row, data.field), valueAt(other, data.rightField))),
  );
}

async function readValueWithTargetsAt(row: Row, field: string): Promise<FieldValueWithTargets | undefined> {
  const value = valueAt(row, field);
  if (value instanceof LinkValue) return row.readLinkedBlob(value.link);
  if (value === undefined || !isValueList(value)) return value;
  const items = await Array.fromAsync(value, (item) =>
    item instanceof LinkValue ? row.readLinkedBlob(item.link) : item,
  );
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the items are those of one field in their order, each link among them given as the blob there, which the compiler does not tell of a list.
  return items as FieldValueWithTargets;
}

async function valueTakenOf(
  row: Row,
  typeRead: MemberType,
  takenField: TakenField,
): Promise<FieldValueWithTargets | undefined> {
  switch (takenField.of) {
    case "link":
      return row;
    case "field":
      return readValueWithTargetsAt(row, takenField.object.data.name);
    case "fieldAt": {
      const { link, name } = takenField.object.data;
      const [value, typeLinked] = [valueAt(row, link), typeRead.typeLinkedAt(link)];
      if (!(value instanceof LinkValue && typeLinked instanceof RowType)) return undefined;
      return readValueWithTargetsAt(typeLinked.parseMember(await row.readLinkedBlob(value.link)), name);
    }
  }
}
