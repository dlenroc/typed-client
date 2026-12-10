# @dlenroc/typed-client

Declare typed HTTP endpoints and call them through Fetch, Playwright, or k6.

## Install

```sh
npm install @dlenroc/typed-client
```

ESM only. Needs Node.js 24.11 or later. In a browser, the Fetch transport
needs `AbortSignal.any`.

## Usage

```ts
import { c } from "@dlenroc/typed-client";
import { fetchTransport } from "@dlenroc/typed-client/fetch";

type User = { id: number; name: string };

export const create = c.endpoint("/users", {
  method: "POST",
  body: c.json<{ name: string }>(),
  responses: {
    201: c.json<User>(),
    422: c.json<{ issues: string[] }>(),
  },
  meta: { operationId: "createUser" },
});

const transport = fetchTransport({ baseUrl: "https://api.example.test/v1" });
const createUser = c.bind(create, transport);

const result = await createUser({ body: { name: "" } });
if (result.status === 422) {
  console.log(result.body.issues);
} else {
  console.log(result.body.id);
}

const created = await createUser({ body: { name: "Ada" }, status: 201 });
console.log(created.body.name);

// Malformed JSON, expecting 400
await createUser({ body: c.raw("{broken"), status: 400 });
```

A call accepts every declared status and returns a union you narrow by
`status`. With `status`, it accepts only that status and throws a
[`ClientError`](#clienterror) for any other.

## API

### c.endpoint(template, definition?)

Declares an endpoint. It returns a frozen object with `method`, `template`,
`params`, `request`, `responses` and `meta`, typed as literals:
`create.method` is `"POST"`, not `string`.

Each `{name}` in the template is a required path parameter and its value is
percent-encoded. A parameter can be part of a segment, as in
`/files/{name}.json`. Braces after `?` or `#`, and an empty `{}`, are literal
text.

#### method

Type: `string`\
Default: `"GET"`

#### body

Type: a [body helper](#body-helpers)\
Default: no body

#### responses

Type: `Record<number, BodyDeclaration | { body?, headers? }>`

The response body for each status. Use `{ body, headers }` to also check the
response headers with a schema or `c.type<T>()`. `{ headers }` alone means a
response without a body.

If there are no declared responses, pass [`status`](#status) on each call.

#### path, query, headers

Type: a [schema](#schemas) or `c.type<T>()`

Without one, `path` is typed from the template, and `query` and `headers`
accept any [fields](#query-and-headers).

#### meta

Type: `object`\
Default: `{}`

Your own data, such as an `operationId`. Errors carry it as
[`error.meta`](#clienterror).

### Body helpers

The same helpers declare request and response bodies.

| Helper           | Request value                   | Decoded response                   |
| ---------------- | ------------------------------- | ---------------------------------- |
| `c.none()`       | Omit the body                   | `undefined`                        |
| `c.json()`       | Any value for `JSON.stringify`  | Parsed JSON                        |
| `c.text()`       | String                          | String                             |
| `c.binary()`     | `ArrayBuffer` or view           | `Uint8Array<ArrayBuffer>`          |
| `c.urlencoded()` | Encoded string or fields        | Record of strings or arrays        |
| `c.multipart()`  | Fields with text or file values | Record of strings, files or arrays |

Each helper except `c.none()` takes an optional schema, as in
`c.text(schema)`. `json`, `text`, `urlencoded` and `multipart` also take a
type argument instead: `c.json<User>()`. Without either, a `c.json()` request
body is optional.

`c.kind(name, schema?)` declares a body kind that only some transports
support, such as Fetch [`blob` and `stream`](#fetchtransportoptions).
TypeScript reports an error at `c.bind` if the transport lacks it.

### Schemas

Any [Standard Schema](https://standardschema.dev/) validator, such as Zod,
works for `path`, `query`, `headers`, and in a body helper. Request schemas
receive the call input. Response schemas receive the raw headers or the
decoded body. Both can transform the value and run asynchronously.

```ts
import { z } from "zod";

const getVerifiedUser = c.bind(
  c.endpoint("/users/{id}", {
    responses: { 200: c.json(z.object({ id: z.number(), name: z.string() })) },
  }),
  transport,
);

const { body: user } = await getVerifiedUser({ path: { id: 42 } });
```

`c.type<T>()` gives a type without validation. It works wherever a schema
does, as in `c.text(c.type<"ok">())`.

### c.bind(endpoints, transport)

Binds an endpoint, or a nested object of endpoints, to a transport. Returns a
function (`operation` below), or an object of functions with the same keys:

```ts
export const getUser = c.endpoint("/users/{id}", { responses: { 200: c.json<User>() } });
const api = c.bind({ users: { get: getUser, create } }, transport);
const user = await api.users.get({ path: { id: 42 } });
```

### operation(input?)

Sends the request and returns `{ status, url, headers, body, transport }`.
Throws a [`ClientError`](#clienterror) if anything fails.

`input` is optional when every part is. A part is optional when its schema
accepts `undefined` (the schema can then supply a default), when a
`c.type<T>()` has only optional keys, or when there is nothing to fill in,
like `path` for a template without parameters.

In any part, `undefined` is the same as leaving the value out.

#### query and headers

Query, URL-encoded and multipart fields take a record or an array of
`[name, value]` pairs. An array value, or a name repeated in the pairs, sends
the field more than once. `null` sends an empty value. Query and URL-encoded
fields also accept an encoded string.

```ts
await api.users.get({
  path: { id: 42 },
  query: { tag: ["one", "two"], blank: null, omitted: undefined },
});
//=> GET /users/42?tag=one&tag=two&blank=
```

Header names are sent as written. Names that differ only in case are one
header, and the last one wins. k6, Playwright and HTTP/2 may change the case.
`null` removes the header, so `content-type: null` also drops the default
`Content-Type`. `""` sends an empty value.

#### body

The value for the declared [body helper](#body-helpers). `null` is sent as
JSON `null`. If `JSON.stringify` fails, the call throws a `request` error.

URL-encoded and multipart bodies follow the [field rules](#query-and-headers).
Fetch and Playwright also accept a `FormData` body.

A multipart file is `{ data, filename?, mediaType? }`. `filename` defaults
to `blob` and `mediaType` to `application/octet-stream`. For a typed array
view, only its own bytes are sent.

```ts
const upload = c.bind(
  c.endpoint("/files", {
    method: "POST",
    body: c.multipart(),
    responses: { 204: c.none() },
  }),
  transport,
);

await upload({
  body: {
    tag: ["one", "two"],
    file: { data: new Uint8Array([1, 2]), filename: "data.bin" },
  },
});
```

A multipart body sets its own `Content-Type` with the boundary, so a
`Content-Type` in `headers` is dropped. To send a different one, pass the
headers with [`c.raw`](#crawvalue-kind).

#### status

Type: `number | number[]` (not empty)\
Default: every declared status

The statuses to accept. The result is narrowed to them, and any other status
throws a `status` error. Without `status`, declared 4xx and 5xx statuses are
accepted too and do not throw. An accepted status that is not declared
returns the raw headers and `body: undefined`; declare it to read its body.

#### timeout

Type: `number`\
Default: Fetch: none, Playwright: 30 s, k6: 60 s

Milliseconds to wait for the response. `0` disables the Playwright timeout,
but can expire at once on Fetch and k6, so use a positive number.

#### follow

Type: `boolean`\
Default: `false`

Follow redirects and return the final response. Without it, declare the 3xx
status or accept it with `status`. Browser Fetch reports an unfollowed
redirect as status 0.

#### discard

Type: `boolean`\
Default: `false`

Check the status and headers, then throw the body away without decoding it.

#### method

Type: `c.raw(string)`

Replaces the method of the endpoint, as in `method: c.raw("PATCH")`.

#### transport

Native request options of the transport, such as Fetch `signal`, Playwright
`maxRetries` or k6 `tags`. A native redirect option (`redirect`,
`maxRedirects` or `redirects`) overrides `follow`, and a k6 `timeout`
overrides `timeout`.

```ts
await api.users.get({ path: { id: 42 }, transport: { signal: controller.signal } });
```

### c.raw(value, kind?)

Skips the schema of one part of a call and sends a string part without
encoding. The other parts are still checked, and responses still use their
schemas.

| Raw part                                    | Effect                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| `path: c.raw("//host/x")`                   | Replaces the rendered template.                                |
| `path: { id: c.raw("a/b") }`                | Sends one parameter without percent-encoding.                  |
| `query: c.raw("a=%ZZ")`                     | Sends the query string as written.                             |
| `headers: c.raw({ "content-length": "9" })` | Skips the headers schema and keeps a multipart `Content-Type`. |
| `body: c.raw("{broken")`                    | Sends a string as the JSON text.                               |
| `body: c.raw("{broken", "text")`            | Sends the value as the given body kind.                        |
| `method: c.raw("PATCH")`                    | Replaces the method.                                           |

A raw JSON string is sent unchanged with `Content-Type: application/json`,
unless the call sets one. Other raw JSON values go through `JSON.stringify`.
An endpoint without a body accepts one only as `c.raw(value, kind)`.

A raw `path` follows the same [base URL](#base-url) rules as a template, so
`c.raw("http://other.test/x")` goes to another host.

### Responses

Header names are lowercase, and repeated values are joined with `", "`.
Node Fetch and Playwright join repeated `Set-Cookie` values with a newline.
Browser Fetch hides `Set-Cookie`.

`transport` holds metadata of the transport, such as Fetch `redirected`,
Playwright `serverAddr` or k6 `timings`.

Consume or cancel a stream that a call returns. Playwright binary bodies,
and multipart file data on Playwright and k6, may be views into a larger
buffer. Use the view itself, as in `new Blob([bytes])`, not its `.buffer`.

### ClientError

```ts
import { ClientError } from "@dlenroc/typed-client";

try {
  await api.users.get({ path: { id: 42 }, timeout: 5000, follow: true });
} catch (error) {
  if (error instanceof ClientError && error.code === "status") {
    // A status that the endpoint does not declare, such as a 500.
    console.error(error.status, error.body); // 500 "Internal Server Error"
  }

  throw error;
}
```

Every error has `code`, `method`, `url` (once known), `meta` and `cause`.
Narrow by `code` for the rest:

| Code        | When                                                          | Fields                                          |
| ----------- | ------------------------------------------------------------- | ----------------------------------------------- |
| `request`   | Nothing was sent: a schema, the URL or the input failed.      | `schema`, `issues`                              |
| `transport` | The transport failed to send or to release the response.      | `status` if received                            |
| `timeout`   | Sending or reading the response timed out.                    | `status` if received                            |
| `status`    | The status is not accepted.                                   | `status`, `headers`, `body`                     |
| `response`  | The body cannot be decoded, or a response schema rejected it. | `status`, `schema`, `issues`, `headers`, `body` |

`schema` names the schema that failed: `path`, `query`, `headers` or `body`
for a `request` error, `headers` or `body` for a `response` error. That
schema reported `issues` or threw `cause`. A `response` error without
`schema` means the body could not be decoded.

For a `response` error, `body` is the decoded value that the body schema
rejected. It is `undefined` if decoding or the headers schema failed.

For a `status` error, `body` is the response text if the `Content-Type` is
JSON, XML, text, URL-encoded or absent, and `undefined` otherwise. Fetch reads
the whole text, so use `discard: true` to skip it, or `timeout` to bound a
slow response. k6 keeps it only in [some cases](#k6transportoptions).

The message names the method and URL (or the template, if the URL was not
built yet), leaving out URL credentials, and adds up to 10 schema issues, the
first line of the cause, or the start of the response text. The `url` and
`cause` fields keep the full values. If releasing the response fails as well,
`cleanupError` holds that second error.

### Base URL

Each transport takes `baseUrl`, prepended as written. No slash is added or
removed, so leave the trailing slash off `baseUrl` and start templates with
`/`.

| Template, with `baseUrl: "https://api.test/v1"` | Sent                          |
| ----------------------------------------------- | ----------------------------- |
| `/users/{id}`, `id: 7`                          | `https://api.test/v1/users/7` |
| `https://other.test/users/{id}`, `id: 7`        | `https://other.test/users/7`  |
| `//cdn.test/{file}`, `file: "a"`                | `https://cdn.test/a`          |

### fetchTransport(options?)

```ts
import { fetchTransport } from "@dlenroc/typed-client/fetch";

const transport = fetchTransport({ baseUrl: "https://api.example.test/v1" });
```

Pass `fetch` to replace `globalThis.fetch`, for example with a stub in tests.

Fetch adds two body kinds for [`c.kind`](#body-helpers), for requests and
responses:

- `blob`: a `Blob` or `File`. Its `type`, if not empty, is the default
  `Content-Type`.
- `stream`: a `ReadableStream` of bytes, read once while sending. Chromium
  streams uploads only over HTTP/2 or later. With `follow: true`, a redirect
  other than 303 fails. A response schema must release its reader lock before
  it returns or throws, and if it returns a new stream, consume or cancel the
  original.

A native `signal` is combined with `timeout`.

A discarded body is read to the end so the connection can be reused, except
`text/event-stream`, which is cancelled. Use `timeout` or a signal to bound a
slow body.

Note: Fetch cannot send a body with `GET` or `HEAD`.

### playwrightTransport(options)

Needs Playwright 1.62 or later. Pass the `request` fixture as `context`:

```ts
import { test } from "@playwright/test";
import { c } from "@dlenroc/typed-client";
import { playwrightTransport } from "@dlenroc/typed-client/playwright";
import { getUser } from "./users.js";

test("get user", async ({ request, baseURL }) => {
  const get = c.bind(getUser, playwrightTransport({ context: request, baseUrl: baseURL }));
  await get({ path: { id: 42 }, status: 200 });
});
```

Without `baseUrl`, Playwright resolves templates under `use.baseURL`, which
drops its last path segment unless it ends with a slash:
`https://api.example.test/v1` and `/users/42` give
`https://api.example.test/users/42`. Pass `baseURL` as `baseUrl` to get the
[usual rules](#base-url).

Headers set on the request context are still sent, so use a context without
inherited authorization for anonymous tests.

A binary body is sent as `application/octet-stream` unless the call sets a
`Content-Type`. `content-type: null` on a request with a body fails as a
`request` error, because Playwright cannot remove the header.

Only `maxRedirects`, `maxRetries`, `ignoreHTTPSErrors` and `signal` are
accepted under `transport`.

`@playwright/test` already brings in `playwright-core`. If TypeScript cannot
find it, install `playwright-core@^1.62.0`.

### k6Transport(options?)

Needs k6 2.2 or later, and `@types/k6@^2.2.0` as a dev dependency for
TypeScript. k6 does not load npm packages, so
[bundle the script](https://grafana.com/docs/k6/latest/using-k6/modules/#use-nodejs-modules)
first.

```ts
import { c } from "@dlenroc/typed-client";
import { k6Transport } from "@dlenroc/typed-client/k6";
import { getUser } from "./users.js";

const loadGet = c.bind(getUser, k6Transport({ baseUrl: "https://api.example.test/v1" }));

export default async function () {
  await loadGet({ path: { id: 42 }, status: 200 });
}
```

Pass `http` to replace the `k6/http` module, for example with a stub in tests.

The `name` tag is the template joined with `baseUrl`, such as
`https://api.example.test/v1/users/{id}`, so all parameter values share one
metric series. A `name` in `transport: { tags }` wins.

With `status`, the accepted statuses are not counted in `http_req_failed`.
Without it, k6 uses its own rule, so a declared 4xx or 5xx is counted as
failed. k6 counts each redirect separately, so with
`follow: true, status: 200` a 302 before the 200 is still counted as failed.
A `responseCallback` in `transport` wins.

k6 reports a failed request as status 0. The call then fails with a
`transport` error whose cause has the k6 `error_code` as `code`. Code 1050 is
a `timeout` error.

k6 keeps a response body only if a status the call accepts declares a body
kind other than `c.none()`, and never with `discard: true`. Otherwise a
`status` error has `body: undefined`.

k6 joins repeated `Set-Cookie` values with `", "`, which is ambiguous when
`Expires` has a comma. Read the live cookies for a URL from
`http.cookieJar().cookiesForURL(url)` instead.

Multipart fields also accept `http.file()` values. Use `[name, value]` pairs
when the part order matters, for example when the file must come last.

### Wrapping a transport

A transport is a function, so a wrapper can change each request. This one
sends a bearer token and, on a `401`, refreshes it and retries once:

```ts
import type { Transport } from "@dlenroc/typed-client";

// `session` is your auth client, with token() and refresh().
function withAuth<Requests extends object, Responses extends object, Options, Metadata extends object>(
  next: Transport<Requests, Responses, Options, Metadata>,
): Transport<Requests, Responses, Options, Metadata> {
  return async (request) => {
    const send = (token: string) =>
      next({ ...request, headers: { authorization: `Bearer ${token}`, ...request.headers } });

    const response = await send(await session.token());
    if (response.status !== 401) return response;

    await response.read("none");
    return send(await session.refresh());
  };
}

const transport = withAuth(fetchTransport({ baseUrl: "https://api.example.test/v1" }));
```

- Repeat the four type parameters. They keep the body kinds, options and
  metadata of the wrapped transport, and a wrapper typed as plain `Transport`
  does not accept `fetchTransport()`.
- Spread `request.headers` last, so a call can still set its own
  `authorization`, or remove it with `null`.
- Release a response with `read("none")` before sending again. A Fetch
  `stream` body is read once, so it cannot be sent again.
- If a built-in transport fails, the wrapper catches an internal error
  whose `cause` is the original error. Callers still get a `ClientError`
  with the original error as its `cause`.

### Custom transport

A `Transport` is an async function that takes a `TransportRequest` and returns
a `TransportResponse`. In `Transport<Requests, Responses>`, `Requests` maps
each body kind it can send to its value type, and `Responses` maps each kind
it can decode to the value `read` returns. Start from `RequestKindMap` and
`ResponseKindMap`. See `TransportRequest` and `TransportResponse` for all
fields.

```ts
import { c, type RequestKindMap, type Transport } from "@dlenroc/typed-client";

const empty: Transport<RequestKindMap, { none: undefined }> =
  async ({ url }) => ({
    url,
    status: 204,
    headers: {},
    read: async () => undefined,
  });

const ping = c.bind(c.endpoint("/ping", { responses: { 204: c.none() } }), empty);
await ping();
```

- `request.reference` tells how the template starts: `absolute` with a
  scheme, `network` with `//`, `path` otherwise. Prefix a `path` URL with your
  base URL and a `network` URL with the scheme of your base URL. Send an
  `absolute` URL as written.
- `read(kind)` is called once. `read("none")` asks to discard the body, so
  release it there too. For an unaccepted status, the client calls
  `read("text")` if the `Content-Type` is textual or missing, and
  `read("none")` otherwise or with `discard: true`. Return `undefined` from
  `read("text")` if there is no text.
- Implement `discard()` if `read()` can return a live value, such as a
  stream. The client calls it when a schema rejects that value.
- Read the call's native options from `request.options`, and return metadata
  as the response's `transport`.
- Apply `request.timeout` and `request.follow` if you can. Throw an error
  named `TimeoutError` to report a `timeout`.
- Before retrying, release the previous response with `read("none")`. If
  building the `TransportResponse` fails, release the native response.

## Types

### Operation

A helper typed with `Operation` accepts the same endpoint bound to Fetch,
Playwright or k6:

```ts
import type { Operation } from "@dlenroc/typed-client";

async function seedUser(createUser: Operation<typeof create>) {
  const { body } = await createUser({ body: { name: "Ada" }, status: 201 });
  return body.id;
}
```

`Operation<typeof create>` has no native options or raw bodies, and its
`transport` metadata is untyped. For those, use the type of the bound
function, as in `typeof api.users.create`.

### InferInput and InferResponse

```ts
import type { InferInput, InferResponse } from "@dlenroc/typed-client";

const input = { body: { name: "Ada" } } satisfies InferInput<typeof create>;
type CreatedUser = InferResponse<typeof create, 201>["body"];
```

`InferInput` leaves out raw values. `InferResponse` without a status is the
union of all declared statuses.
