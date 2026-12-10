import {
  binary,
  endpoint,
  json,
  kind,
  multipart,
  none,
  text,
  type,
  urlencoded,
} from "./core/endpoint.js";
import { bind } from "./core/bind.js";
import { raw } from "./core/raw.js";

export { ClientError } from "./core/errors.js";
export type { Raw } from "./core/raw.js";
export type { InferInput, InferResponse, Operation } from "./core/bind-types.js";
export type { BodyDeclaration, Endpoint, TypeHint } from "./core/endpoint-types.js";
export type {
  JsonValue,
  RequestKindMap,
  ResponseHeaders,
  ResponseKindMap,
  Transport,
  TransportRequest,
  TransportResponse,
} from "./core/types.js";

export const c = {
  /**
   * Declare an HTTP endpoint.
   *
   * Each `{name}` in the path, as in `/users/{id}`, is a required path
   * parameter. The method defaults to `GET`. Without declared responses,
   * every call must pass `status`.
   *
   * @example
   * ```ts
   * const createUser = c.endpoint("/users", {
   *   method: "POST",
   *   body: c.json<{ name: string }>(),
   *   responses: { 201: c.json<{ id: number }>(), 409: c.none() },
   * });
   * ```
   */
  endpoint,

  /**
   * A type without runtime validation, used in place of a schema.
   *
   * @example
   * ```ts
   * c.endpoint("/users", { query: c.type<{ page?: number }>() });
   * c.text(c.type<"ok">());
   * ```
   */
  type,

  /**
   * JSON body, typed by a type argument or a schema.
   *
   * Without either, a request body is optional and takes any value for
   * `JSON.stringify`, and a response body is the parsed JSON.
   *
   * @example
   * ```ts
   * c.json<User>();
   * c.json(UserSchema);
   * ```
   */
  json,

  /**
   * Text body, typed by a type argument or a schema.
   */
  text,

  /**
   * Binary body. You send an `ArrayBuffer` or a view and get a `Uint8Array`
   * back.
   */
  binary,

  /**
   * URL-encoded form body. You send an encoded string or fields and get a
   * record of strings or string arrays back.
   */
  urlencoded,

  /**
   * Multipart form body. You send fields with text or file values and get a
   * record of strings, files, or arrays of them back.
   */
  multipart,

  /** No body. A response body is discarded without decoding. */
  none,

  /**
   * Body kind that only some transports support, such as Fetch `blob` or
   * `stream`. Binding to a transport without it is a type error.
   */
  kind,

  /**
   * Bind endpoints to a transport. Returns a function for an endpoint, or an
   * object of functions with the same keys for a nested object of endpoints.
   *
   * Transports come from `/fetch`, `/playwright` and `/k6`. See
   * {@link Transport} to write one.
   *
   * @example
   * ```ts
   * import { fetchTransport } from "@dlenroc/typed-client/fetch";
   *
   * const transport = fetchTransport({ baseUrl: "https://api.example.test" });
   * const create = c.bind(createUser, transport);
   * const { body } = await create({ body: { name: "Ada" }, status: 201 });
   * ```
   */
  bind,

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
  raw,
};
