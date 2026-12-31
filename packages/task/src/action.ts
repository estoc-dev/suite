import {
  DataObject,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  type Link,
  LinkValue,
  type SchemaObject,
  type TaggedObject,
  type Value,
} from "@estoc/object";
import type { Clock, Reading } from "./reading.ts";

export interface ActionAnswer<R extends SchemaObject> {
  readonly result: DataWithTargetsOf<R>;
  /**
   * must: give as a root a statement that the program composed itself, and put an object that came from elsewhere
   * inside one, as `encodeInbound` does. What reads the `roots` of the store takes each for a statement recorded
   * here, and nothing checks whose it is.
   */
  readonly roots: Iterable<TaggedObject>;
}

export interface ActionOutcome<R extends SchemaObject> {
  readonly result: DataObject<R>;
  readonly roots: readonly TaggedObject[];
}

type Run<Q extends SchemaObject, R extends SchemaObject> = (
  request: DataObject<Q>,
  reading: Reading,
  clock: Clock,
) => ActionAnswer<R> | Promise<ActionAnswer<R>>;

type RunInEnvironment<Q extends SchemaObject, R extends SchemaObject, E extends object> = (
  request: DataObject<Q>,
  reading: Reading,
  clock: Clock,
  environment: E,
) => ActionAnswer<R> | Promise<ActionAnswer<R>>;

/** why: the schema of a request does not say what its links are to; there a link is to anything. */
type TargetSchemas<Q extends SchemaObject> = {
  readonly [K in keyof DataOf<Q>]?: Exclude<DataOf<Q>[K], undefined> extends
    | LinkValue<DataObject<infer S extends SchemaObject>>
    | readonly LinkValue<DataObject<infer S extends SchemaObject>>[]
    ? S
    : never;
};

export class Action<Q extends SchemaObject, R extends SchemaObject> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: TargetSchemas<Q>;
  readonly isPerformedOnce: boolean;
  readonly #run: Run<Q, R>;

  constructor(
    requestSchema: Q,
    resultSchema: R,
    run: Run<Q, R>,
    targetSchemas: TargetSchemas<Q> = {},
    isPerformedOnce = false,
  ) {
    this.requestSchema = requestSchema;
    this.resultSchema = resultSchema;
    this.#run = run;
    this.targetSchemas = targetSchemas;
    this.isPerformedOnce = isPerformedOnce;
  }

  taking<K extends keyof DataOf<Q>>(field: K, schema: NonNullable<TargetSchemas<Q>[K]>): Action<Q, R> {
    return new Action(
      this.requestSchema,
      this.resultSchema,
      this.#run,
      { ...this.targetSchemas, [field]: schema },
      this.isPerformedOnce,
    );
  }

  /**
   * why: what an action does outside the store is not undone where the commit of its roots fails, nor where the
   * program ends before it. So a host records the request of such an action before it runs it, and runs it once
   * for that request.
   */
  performedOnce(): Action<Q, R> {
    return new Action(this.requestSchema, this.resultSchema, this.#run, this.targetSchemas, true);
  }

  /**
   * - must: commit the roots of the outcome to the store that `reading` is of, as the action records nothing
   *   itself.
   * - why: what a field takes is read of the request and not of `reading`, so a request is performed that links
   *   to what the store does not hold.
   */
  async perform(request: DataObject<Q>, reading: Reading, clock: Clock): Promise<ActionOutcome<R>> {
    const targetSchemas: { readonly [field: string]: SchemaObject | undefined } = this.targetSchemas;
    for (const [field, schema] of Object.entries(targetSchemas)) {
      if (schema === undefined) continue;
      for (const link of linksAt(request.data[field])) new DataObject(await request.readLinkedObject(link), schema);
    }
    const { result, roots } = await this.#run(request, reading, clock);
    return { result: encodeObject(this.resultSchema, result), roots: Array.from(roots) };
  }
}

export class UnboundAction<Q extends SchemaObject, R extends SchemaObject, E extends object> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: TargetSchemas<Q>;
  readonly isPerformedOnce: boolean;
  readonly #run: RunInEnvironment<Q, R, E>;

  constructor(
    requestSchema: Q,
    resultSchema: R,
    run: RunInEnvironment<Q, R, E>,
    targetSchemas: TargetSchemas<Q> = {},
    isPerformedOnce = false,
  ) {
    this.requestSchema = requestSchema;
    this.resultSchema = resultSchema;
    this.#run = run;
    this.targetSchemas = targetSchemas;
    this.isPerformedOnce = isPerformedOnce;
  }

  taking<K extends keyof DataOf<Q>>(field: K, schema: NonNullable<TargetSchemas<Q>[K]>): UnboundAction<Q, R, E> {
    return new UnboundAction(
      this.requestSchema,
      this.resultSchema,
      this.#run,
      { ...this.targetSchemas, [field]: schema },
      this.isPerformedOnce,
    );
  }

  performedOnce(): UnboundAction<Q, R, E> {
    return new UnboundAction(this.requestSchema, this.resultSchema, this.#run, this.targetSchemas, true);
  }

  boundTo(environment: E): Action<Q, R> {
    return new Action(
      this.requestSchema,
      this.resultSchema,
      (request, reading, clock) => this.#run(request, reading, clock, environment),
      this.targetSchemas,
      this.isPerformedOnce,
    );
  }
}

export function actionOver<Q extends SchemaObject, R extends SchemaObject>(
  requestSchema: Q,
  resultSchema: R,
  run: (
    request: DataObject<Q>,
    reading: Reading,
    clock: Clock,
  ) => NoInfer<ActionAnswer<R>> | Promise<NoInfer<ActionAnswer<R>>>,
): Action<Q, R> {
  return new Action(requestSchema, resultSchema, run);
}

export function unboundActionOver<Q extends SchemaObject, R extends SchemaObject, E extends object>(
  requestSchema: Q,
  resultSchema: R,
  run: (
    request: DataObject<Q>,
    reading: Reading,
    clock: Clock,
    environment: E,
  ) => NoInfer<ActionAnswer<R>> | Promise<NoInfer<ActionAnswer<R>>>,
): UnboundAction<Q, R, E> {
  return new UnboundAction(requestSchema, resultSchema, run);
}

function linksAt(value: Value | undefined): Link<unknown>[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((each) => each instanceof LinkValue).map(({ link }) => link);
}
