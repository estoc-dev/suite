import type { Closed, Collection } from "@estoc/collection";
import { type Blob, DecodedObject, type Link, type Scope } from "@estoc/object";
import { type InputRead, type Query, readInputsOf } from "@estoc/query";
import { quoted, type Sql, sql, verbatim } from "@estoc/store/sqlite";
import { columnOf, rowSchemaOf } from "./columns.ts";
import { columnsOf, type MembersGivenTable, valuesOf } from "./filled-tables.ts";
import type { StatementInput } from "./statement-input.ts";

const [heldBlobsName, linksOfHeldName] = [verbatim("temp._heldBlobs"), verbatim("temp._linksOfHeld")];

const nameOfInput = ({ node }: Query): Sql => sql`temp.${quoted(`_input ${node.object.link}`)}`;

interface TableOfMembersKept {
  readonly table: MembersGivenTable;
  readonly sqlKeepingMembers: readonly Sql[];
}

/** must: create the tables before a statement of the query read is run, and drop them in the same transaction. */
export class ClosedInput implements StatementInput {
  readonly rowsMade = undefined;
  readonly heldBlobs = sql`SELECT link FROM ${heldBlobsName}`;
  readonly #inputs: readonly InputRead[];
  readonly #blobs: Collection<Blob>;
  readonly #tablesOfMembersKept = new Map<Link<unknown>, TableOfMembersKept>();

  private constructor(inputs: readonly InputRead[], blobs: Collection<Blob>) {
    this.#inputs = inputs;
    this.#blobs = blobs;
  }

  static async readFrom(closed: Closed<Collection<Blob>>, query: Query): Promise<ClosedInput> {
    return new ClosedInput(await readInputsOf(query, closed), await closed.readBlobs());
  }

  /** why: the blobs read, and not the collection that they were read of, which may read them all again for each link. */
  get scope(): Scope {
    return { get: async (link) => this.#blobs.get(link) };
  }

  sqlMembersReadAs(query: Query): Sql {
    return sql`SELECT * FROM ${nameOfInput(query)}`;
  }

  sqlLinksOfHeldIn(): Sql {
    return linksOfHeldName;
  }

  membersKeptOf(): undefined {
    return undefined;
  }

  hasFilledTablesOf(): boolean {
    return false;
  }

  /**
   * why: the tables file holds results derived from the store alone, and a closed collection may have members that
   * the store does not hold.
   */
  nameTableOfMembersGiven(definition: Link<unknown>): Sql {
    return sql`temp.${quoted(`_given ${definition}`)}`;
  }

  keepMembersGiven(table: MembersGivenTable, sqlKeepingMembers: readonly Sql[]): void {
    const kept = this.#tablesOfMembersKept.get(table.definition)?.sqlKeepingMembers ?? [];
    this.#tablesOfMembersKept.set(table.definition, { table, sqlKeepingMembers: [...kept, ...sqlKeepingMembers] });
  }

  *sqlCreatingTables(): Iterable<Sql> {
    yield sql`CREATE TABLE ${heldBlobsName} (link TEXT PRIMARY KEY) WITHOUT ROWID`;
    yield sql`
      CREATE TABLE ${linksOfHeldName} (object TEXT NOT NULL, link TEXT NOT NULL, PRIMARY KEY (object, link))
      WITHOUT ROWID`;
    for (const blob of this.#blobs) {
      yield sql`INSERT INTO ${heldBlobsName} VALUES (${blob.link})`;
      for (const link of blob instanceof DecodedObject ? blob.links : [])
        yield sql`INSERT OR IGNORE INTO ${linksOfHeldName} VALUES (${blob.link}, ${link})`;
    }
    for (const { input, members } of this.#inputs) {
      const [name, rowSchema] = [nameOfInput(input), rowSchemaOf(input)];
      const columns = columnsOf(rowSchema);
      yield sql`CREATE TABLE ${name} (${columnOf()} TEXT PRIMARY KEY ${columns}) WITHOUT ROWID`;
      for (const member of members)
        yield sql`
          INSERT INTO ${name} (${columnOf()} ${columns}) VALUES (${member.link} ${valuesOf(rowSchema, member)})`;
    }
    for (const { table, sqlKeepingMembers } of this.#tablesOfMembersKept.values()) {
      yield table.sqlMaking;
      yield* sqlKeepingMembers;
    }
  }

  get sqlDroppingTables(): Sql[] {
    return [
      heldBlobsName,
      linksOfHeldName,
      ...this.#inputs.map(({ input }) => nameOfInput(input)),
      ...Array.from(this.#tablesOfMembersKept.values(), ({ table }) => table.name),
    ].map((name) => sql`DROP TABLE ${name}`);
  }
}
