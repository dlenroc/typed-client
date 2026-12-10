import { AdapterFailure, FailureWithCleanupError } from "./core/errors.js";
import type {
  MultipartResponse,
  MultipartResponseValue,
  RequestKindMap,
  ResponseHeaders,
  ResponseKindMap,
  Transport,
  TransportResponse,
} from "./core/types.js";
import {
  appendResponseHeader,
  appendValue,
  asFormData,
  asSearchParams,
  createUrlResolver,
  decodeUrlEncoded,
  encodeJson,
  encodeUtf8,
  prepareHeaders,
} from "./http.js";

interface FetchRequestKinds extends RequestKindMap {
  /**
   * A `Blob` or `File`. Fetch uses its `type`, if not empty, as the default
   * `Content-Type`.
   */
  readonly blob: Blob;

  /**
   * A `ReadableStream` of bytes, read once while sending. Chromium streams
   * uploads only over HTTP/2 or later. With `follow: true`, a redirect other
   * than 303 fails.
   */
  readonly stream: ReadableStream<Uint8Array>;
}

interface FetchResponseKinds extends ResponseKindMap {
  readonly blob: Blob;

  /**
   * A `ReadableStream` of bytes. Consume or cancel it. A schema must release
   * its reader lock before it returns or throws.
   */
  readonly stream: ReadableStream<Uint8Array>;
}

/** Metadata of a Fetch response, as the result's `transport`. */
export interface FetchMetadata {
  readonly redirected: boolean;
  readonly type: ResponseType;
}

/**
 * Passed to `fetch`. `redirect` here overrides `follow`. The transport
 * combines `signal` here with `timeout`.
 */
type FetchNativeOptions = Omit<RequestInit, "method" | "headers" | "body">;

async function decodeFormData(form: FormData): Promise<MultipartResponse> {
  const target: Record<string, MultipartResponseValue | MultipartResponseValue[]> =
    Object.create(null);

  for (const [name, item] of form) {
    appendValue(
      target,
      name,
      typeof item === "string"
        ? item
        : {
            data: new Uint8Array(await item.arrayBuffer()),
            filename: item.name,
            mediaType: item.type,
          },
    );
  }

  return target;
}

class FetchResponseHandle implements TransportResponse<FetchResponseKinds, FetchMetadata> {
  readonly status: number;
  readonly url: string;
  readonly headers: ResponseHeaders;
  readonly transport: FetchMetadata;

  private state: "unread" | "read" | "stream" = "unread";

  constructor(
    private readonly native: Response,
    requestUrl: string,
  ) {
    this.status = native.status;
    this.url = native.url || requestUrl;
    this.transport = { redirected: native.redirected, type: native.type };

    // Fetch joins repeated values, except Set-Cookie.
    const headers: Record<string, string> = Object.create(null);
    for (const [name, value] of native.headers) {
      appendResponseHeader(headers, name, value);
    }

    this.headers = headers;
  }

  private async releaseUnreadBody() {
    const stream = this.native.body;
    if (stream === null) return;

    if (/^text\/event-stream\s*(?:;|$)/i.test(this.headers["content-type"] ?? "")) {
      await stream.cancel();
      return;
    }

    const reader = stream.getReader();
    try {
      while (!(await reader.read()).done) {
        // Drain each chunk so the connection can be reused.
      }
    } finally {
      reader.releaseLock();
    }
  }

  async read<Kind extends keyof FetchResponseKinds>(
    kind: Kind,
  ): Promise<FetchResponseKinds[Kind]> {
    if (this.state !== "unread") {
      throw new TypeError("Response has already been read");
    }

    this.state = "read";
    const response = this.native;

    if (kind === "none") {
      await this.releaseUnreadBody();
      return undefined as never;
    }

    if (kind === "text") {
      return (await response.text()) as never;
    }

    if (kind === "json") {
      return (await response.json()) as never;
    }

    if (kind === "binary") {
      return new Uint8Array(await response.arrayBuffer()) as never;
    }

    if (kind === "urlencoded") {
      return decodeUrlEncoded(await response.text()) as never;
    }

    if (kind === "multipart") {
      // Native formData() also accepts URL-encoded bodies.
      if (!/^multipart\/form-data\s*(?:;|$)/i.test(this.headers["content-type"] ?? "")) {
        const error = new TypeError("Multipart response is not multipart/form-data");

        try {
          await this.releaseUnreadBody();
        } catch (cleanupError) {
          throw new FailureWithCleanupError(error, cleanupError);
        }

        throw error;
      }

      return (await decodeFormData(await response.formData())) as never;
    }

    if (kind === "blob") {
      return (await response.blob()) as never;
    }

    if (kind === "stream") {
      const stream = response.body;
      if (stream === null) {
        throw new TypeError("Response stream is unavailable");
      }

      this.state = "stream";
      return stream as never;
    }

    throw new TypeError(`Unsupported response kind: ${String(kind)}`);
  }

  async discard() {
    if (this.state === "stream") {
      this.state = "read";
      await this.native.body?.cancel();
    }
  }
}

/** Transport returned by {@link fetchTransport}. */
export type FetchTransport = Transport<
  FetchRequestKinds,
  FetchResponseKinds,
  FetchNativeOptions,
  FetchMetadata
>;

/**
 * Transport for the Fetch API of a browser or Node.js 24.11+.
 *
 * Native options such as `signal` go under the call's `transport`. It can
 * also send and receive `blob` and `stream` bodies. Throws a `TypeError` if
 * no Fetch is available.
 *
 * @example
 * ```ts
 * import { c } from "@dlenroc/typed-client";
 * import { fetchTransport } from "@dlenroc/typed-client/fetch";
 *
 * const transport = fetchTransport({ baseUrl: "https://api.example.test" });
 * const health = c.bind(c.endpoint("/health"), transport);
 * await health({ status: 204, timeout: 5000 });
 * ```
 */
export function fetchTransport(
  config: {
    /**
     * Prepended as written to a template or raw path without a scheme. A path
     * starting with `//` takes only its scheme.
     */
    readonly baseUrl?: string;

    /** Fetch to use instead of `globalThis.fetch`, for example a stub. */
    readonly fetch?: typeof globalThis.fetch;
  } = {},
): FetchTransport {
  const fetch = config.fetch ?? globalThis.fetch;
  const resolveUrl = createUrlResolver(config.baseUrl);

  if (typeof fetch !== "function") {
    throw new TypeError("Fetch API is unavailable");
  }

  return async (request) => {
    const url = resolveUrl(request);
    let prepared = false;

    try {
      const native = request.options;

      // DOM `RequestInit` has no `duplex`, which a stream body needs.
      const options: RequestInit & { duplex?: "half" } = { ...native, method: request.method };
      if (native !== undefined) {
        delete options.headers;
        delete options.body;
      }

      let body: BodyInit | undefined;
      if (request.body !== undefined) {
        switch (request.bodyKind) {
          case "none":
            throw new TypeError("Request body kind none does not allow a body");

          case "json":
            body = encodeJson(request.body);
            break;

          case "text":
            body = request.body as string;
            break;

          case "binary":
          case "blob":
            body = request.body as BodyInit;
            break;

          case "urlencoded": {
            const fields = request.body as RequestKindMap["urlencoded"];
            body = typeof fields === "string" ? fields : asSearchParams(fields);
            break;
          }

          case "multipart":
            body = asFormData(request.body as RequestKindMap["multipart"]);
            break;

          case "stream":
            body = request.body as FetchRequestKinds["stream"];
            options.duplex = "half";
            break;

          default:
            throw new TypeError(`Unsupported request body kind: ${String(request.bodyKind)}`);
        }
      }

      if (request.headers !== undefined || body !== undefined) {
        const selected = prepareHeaders(request.headers, request.bodyKind, body !== undefined);

        if (selected.contentTypeSuppressed) {
          // Fetch leaves Content-Type unset for byte bodies.
          if (typeof body === "string" || body instanceof URLSearchParams) {
            body = encodeUtf8(body.toString()) as BodyInit;
          } else if (body instanceof FormData) {
            body = await new Response(body).arrayBuffer();
          } else if (body instanceof Blob) {
            // A slice has an empty type and shares the data without a copy.
            body = body.slice();
          }
        }

        // A plain record keeps the caller's header name case.
        options.headers = selected.fields;
      }

      if (body !== undefined) {
        options.body = body;
      }

      if (options.redirect === undefined) {
        options.redirect = request.follow ? "follow" : "manual";
      }

      if (request.timeout !== undefined) {
        const limit = AbortSignal.timeout(request.timeout);
        options.signal = options.signal ? AbortSignal.any([options.signal, limit]) : limit;
      }

      prepared = true;
      return new FetchResponseHandle(await fetch(url, options), url);
    } catch (failure) {
      throw new AdapterFailure(prepared ? "transport" : "request", url, failure);
    }
  };
}
