import type {
  Endpoint,
  NormalizedRequest,
  NormalizedResponse,
} from "./endpoint-types.js";

type SchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardIssue[] };

/**
 * A [Standard Schema](https://standardschema.dev/) validator, such as Zod.
 * Request schemas receive the call input, and response schemas the raw
 * headers or the decoded body. They can transform the value and run
 * asynchronously.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => SchemaResult<Output> | Promise<SchemaResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}

export interface StandardIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type FieldScalar = string | number | boolean | bigint | null | undefined;

type PairInput<Value> = readonly (readonly [string, Value])[];

export type Fields<Value> =
  | Readonly<Record<string, Value | readonly Value[]>>
  | PairInput<Value>;

/**
 * A query string, sent as written, or fields as a record or
 * `[name, value]` pairs. An array value or a repeated name sends the field
 * more than once. `undefined` omits a field, and `null` sends an empty
 * value.
 */
export type QueryInput = string | Fields<FieldScalar>;

/**
 * Request headers. Names are sent as written. Names that differ only in case
 * are one header, and the last spelling and value win. k6, Playwright and
 * HTTP/2 may change the case. `undefined` leaves a header out, `null`
 * removes it, and `content-type: null` also drops the default `Content-Type`.
 * `""` sends an empty value.
 */
export type HeaderInput = Readonly<Record<string, FieldScalar>>;

/** Bytes to send. A view sends only its own byte range. */
export type BinaryInput = ArrayBuffer | ArrayBufferView;

export interface MultipartFile<Data = BinaryInput> {
  readonly data: Data;

  /** File name. Defaults to `blob` when sent. */
  readonly filename?: string;

  /** Media type. Defaults to `application/octet-stream` when sent. */
  readonly mediaType?: string;
}

// k6 has no FormData global. Browser and Node consumers use their native type.
export type NativeFormData = typeof globalThis extends {
  FormData: { prototype: infer Form };
} ? Form : never;

/**
 * Fields as a record or `[name, value]` pairs, or a native `FormData`. An
 * array value or a repeated name sends the field more than once.
 * `undefined` omits a field, and `null` sends an empty value.
 */
export type MultipartInput = Fields<FieldScalar | MultipartFile> | NativeFormData;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue | undefined };

export type UrlEncodedResponse = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

export type MultipartResponseValue = string | MultipartFile<Uint8Array<ArrayBuffer>>;

export type MultipartResponse = Readonly<
  Record<string, MultipartResponseValue | readonly MultipartResponseValue[] | undefined>
>;

/**
 * Response headers with lowercase names. Repeated values are joined with
 * `", "`. Repeated `Set-Cookie` values are joined with a newline, except on
 * k6, which joins them with `", "` itself.
 */
export type ResponseHeaders = {
  readonly [Name in string]: string | undefined;
};

/**
 * Request body kinds and the values they send. Extend it to describe what a
 * custom transport can send.
 */
export interface RequestKindMap {
  readonly none: undefined;

  /**
   * Sent with `JSON.stringify`. If that fails, the call throws a `request`
   * error.
   */
  readonly json: unknown;
  readonly text: string;
  readonly binary: BinaryInput;
  readonly urlencoded: QueryInput;

  /**
   * The encoder sets the boundary, so the client drops a `Content-Type`
   * that the call sets, unless the headers are raw.
   */
  readonly multipart: MultipartInput;
}

/**
 * Response body kinds and what they decode to. Extend it to describe what a
 * custom transport can decode.
 */
export interface ResponseKindMap {
  readonly none: undefined;
  readonly json: JsonValue;
  readonly text: string;
  readonly binary: Uint8Array<ArrayBuffer>;
  readonly urlencoded: UrlEncodedResponse;
  readonly multipart: MultipartResponse;
}

/**
 * How a template or raw path starts: `absolute` with a scheme, `network` with
 * `//`, and `path` otherwise.
 */
export type Reference = "absolute" | "network" | "path";

/** Request prepared for a transport. Treat nested values as read-only. */
export interface TransportRequest<
  Requests extends object = RequestKindMap,
  Responses extends object = ResponseKindMap,
  Options = unknown,
> {
  /** Endpoint of this call, by reference. */
  readonly endpoint: Endpoint<
    string,
    string,
    NormalizedRequest,
    {
      readonly [status: number]: NormalizedResponse & {
        readonly body: { readonly kind: keyof Responses & string };
      };
    }
  >;

  method: string;

  /** Rendered template and query, or the raw `path` string. */
  url: string;

  /** How the template or raw path starts. Parameter values do not change it. */
  reference: Reference;

  /** Headers to send. Values are a scalar or `null`, never `undefined`. */
  headers?: HeaderInput | undefined;

  bodyKind: keyof Requests & string;

  /** `undefined` means no body. `null` is a value, sent as JSON `null`. */
  body?: unknown;

  /** `true` if the body will not be decoded. */
  discard: boolean;

  /** Milliseconds to wait for the response, if the call set a limit. */
  timeout: number | undefined;

  /** `true` if redirects must be followed. */
  follow: boolean;

  /** The call's `status`, if set. */
  status: number | readonly number[] | undefined;

  /** The call's `transport` options, by reference. */
  readonly options: Options | undefined;
}

/**
 * Response returned by a transport. The client calls `read` at most once. The
 * caller owns live values, such as a stream, that a successful call returns.
 */
export type TransportResponse<
  Responses extends object = ResponseKindMap,
  Metadata extends object = never,
> = {
  readonly status: number;
  readonly url: string;
  readonly headers: ResponseHeaders;

  /**
   * Decode the body as `kind` and release what the result does not need.
   * `none` discards the body. For a `status` error the client may ask for
   * `text` even if no endpoint declares it. Return `undefined` if there is no
   * text. If releasing fails as well, set that error as `cleanupError` on the
   * error you throw.
   */
  read<Kind extends (keyof Responses & string) | "none" | "text">(
    kind: Kind,
  ): Promise<(Responses & {
    readonly none: undefined;
    readonly text: "text" extends keyof Responses ? Responses["text"] : string | undefined;
  })[Kind]>;

  /**
   * Release a live value that `read` returned, for example a stream. The
   * client calls it when a schema rejects that value.
   */
  discard?(): Promise<void>;
} & ([Metadata] extends [never]
  ? { readonly transport?: undefined }
  : {
      /**
       * Transport metadata, set on every response. Copy out values that would
       * otherwise keep the native response alive.
       */
      readonly transport: Metadata;
    });

/**
 * Sends a prepared {@link TransportRequest} and returns a
 * {@link TransportResponse}. See "Custom transport" in the README for the
 * rules.
 *
 * @example
 * ```ts
 * const empty: Transport<RequestKindMap, { none: undefined }> =
 *   async ({ url }) => ({
 *     url,
 *     status: 204,
 *     headers: {},
 *     read: async () => undefined,
 *   });
 * const endpoint = c.endpoint("/ping", { responses: { 204: c.none() } });
 * const ping = c.bind(endpoint, empty);
 * await ping();
 * ```
 */
export type Transport<
  Requests extends object = RequestKindMap,
  Responses extends object = ResponseKindMap,
  Options = object,
  Metadata extends object = never,
> = (
  request: TransportRequest<Requests, Responses, Options>,
) => Promise<TransportResponse<Responses, Metadata>>;

export type AnyTransport = (
  request: TransportRequest<any, {}, any>,
) => Promise<TransportResponse<{}, never> | TransportResponse<{}, object>>;
