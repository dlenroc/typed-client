import type { RequestKindMap } from "./types.js";

// A registered symbol. A raw value from a second copy of the package has the
// same mark.
const rawMark: unique symbol = Symbol.for("@dlenroc/typed-client/raw") as never;

/**
 * A value with its body kind. The kind is `undefined` if the position has no
 * kind.
 */
export type RawPair = readonly [value: unknown, kind: string | undefined];

/** Each body kind of `Map`, other than `none`, paired with its value type. */
export type KindPairs<Map> = {
  [Kind in Exclude<keyof Map & string, "none">]: readonly [Map[Kind], Kind];
}[Exclude<keyof Map & string, "none">];

type CorePairs = KindPairs<RequestKindMap> | readonly [unknown, undefined];

type ValueOf<Pairs extends RawPair, Kind> =
  Pairs extends readonly [infer Value, Kind] ? Value : never;

// The position of a call infers `Pairs` through this type.
type PairOf<Pairs extends RawPair, Kind> = Extract<Pairs, readonly [unknown, Kind]>;

type KindOf<Pairs extends RawPair> = Pairs[1] & string;

// An invalid kind is reported on the argument, so the result does not report
// it again.
type Checked<Pairs extends RawPair, Kind, Type> =
  [KindOf<Pairs>] extends [Kind] ? any : Type;

/**
 * A call value marked with `c.raw`. The client skips the schema of its part
 * and sends a string without encoding it.
 */
export interface Raw<Pair extends RawPair = RawPair> {
  readonly [rawMark]: Pair;
}

export function isRaw(value: unknown): value is Raw {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Partial<Raw>)[rawMark])
  );
}

/** The value and the kind of a raw part. */
export function rawParts(value: Raw): RawPair {
  return value[rawMark];
}

/**
 * Send one part of a call without its schema, for negative tests. Strings
 * are sent without encoding: a raw path, path parameter or query string as
 * written, and a raw string for a JSON body as the JSON text. The other
 * parts are still checked. `c.raw(value, kind)` sends a body as another
 * body kind.
 *
 * @example
 * ```ts
 * await create({ body: c.raw("{broken"), status: 400 });
 * await create({ body: c.raw("plain", "text"), status: 415 });
 * await get({ path: { id: c.raw("a/b") }, status: 404 });
 * await get({ path: c.raw("//host/x"), status: 200 });
 * ```
 */
export function raw<const Value>(value: Value): Raw<readonly [Value, undefined]>;
export function raw<
  Pairs extends RawPair = CorePairs,
  const Kind extends Pairs[1] & string = Pairs[1] & string,
>(
  value: ValueOf<Pairs, Kind>,
  kind: Kind,
): Raw<PairOf<Pairs, Checked<Pairs, Kind, Kind>>>;
export function raw(value: unknown, kind?: string): Raw {
  return Object.freeze({ [rawMark]: Object.freeze([value, kind] as const) });
}
