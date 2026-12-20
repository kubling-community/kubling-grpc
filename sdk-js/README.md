# Kubling gRPC for Node.js

Generated Protocol Buffer messages, gRPC clients and feature constants for
Node.js and TypeScript. The source contract is `proto/kubling/v1/` at the
repository root. This package joins the coordinated release train at `1.3.0`.

## Installation

Requires Node.js 22 or later. CommonJS and ESM entry points include TypeScript
declarations. The validation matrix covers Node.js 22 and 24.

```sh
npm install @kubling/grpc@1.3.0
```

```js
import { QueryServiceClient, credentials } from "@kubling/grpc";

const client = new QueryServiceClient("localhost:50051", credentials.createSsl());
// Use client.getServerInfo, client.execute, client.exec, client.query, etc.
client.close();
```

CommonJS exposes the same API:

```js
const { QueryServiceClient, credentials } = require("@kubling/grpc");
```

Clients use the callback and stream APIs of `@grpc/grpc-js`. The exports include
`SessionServiceClient`, `QueryServiceClient`, `LobServiceClient`, their service
definitions, all canonical messages and enums, and `credentials`, `Metadata`
and `status` from the transport runtime. Registry installs need neither Buf nor
protoc. Browser transports are outside this package's support scope.

## Message representation

| Protocol type | JavaScript representation |
|---|---|
| `int64`, `uint64`, counts, offsets and limits | `bigint` |
| Arbitrary integer and decimal values | Exact strings |
| DATE, TIME and local TIMESTAMP values | Strings, preserving fractional seconds |
| `bytes` | Node.js `Buffer` |
| Explicit optional scalar | Value or `undefined`; zero/false is present |
| Message field | Message or `undefined` |
| `oneof` | Discriminated union `{ $case, value }`, or `undefined` |
| Enum field | Numeric enum; unknown wire numbers are retained |

Create messages with their generated `create` or `fromPartial` methods; use
`encode(...).finish()` and `decode(...)` for binary protobuf serialization.
Property and RPC names use camelCase. Published protobuf field names, numbers
and RPC paths are unchanged.

```ts
import { Parameter, ValueType } from "@kubling/grpc";

const parameter = Parameter.create({
  value: { kind: { $case: "nullValue", value: {} } },
  declaredType: { type: ValueType.VALUE_TYPE_LONG },
});
```

Pass 64-bit inputs as `bigint` or exact strings to `create`/`fromPartial`.
Do not pass an already rounded JavaScript number. JSON conversion helpers are
disabled; `JSON.stringify` does not serialize `bigint` by default. Application
JSON formats must explicitly choose a lossless string representation.

An absent/unknown oneof alternative is not null or successful completion.
Unknown fields are skipped during decoding and are not preserved when
re-encoding; this package is not an unknown-field forwarding proxy.

## Capabilities, execution and diagnostics

Obtain effective capabilities with authenticated `getServerInfo` before using
`execute`, typed parameters, arrays or LOBs. Feature constants are exported from
the package root and `@kubling/grpc/features`. They are generated from
`protocol/features.json`; their presence in the package does not prove server
support.

- `generic_execute_v1` is required for `execute`. If absent, use a legacy RPC
  only when the statement kind is known before execution. Never probe and replay.
- Set `allowPartialResults` per execution. It defaults to false. Accepting
  `partial_results_v1` requires interpreting `ExecutionEnd.completeness` and
  `KublingWarning.role`; messages, stable codes and warning order do not decide
  completeness. COMPLETE may still contain general warnings.
- The caller owns Execute state-machine validation. Generated bindings expose
  all events and fields and do not aggregate rows, validate negotiation, or
  interpret the stream automatically. Success requires `ExecutionEnd` and final
  gRPC OK. An interrupted stream is not a successful partial result.
- Preserve opaque transaction IDs and affinity. Echo an issued routing token in
  the `kubling-affinity` metadata, and keep the owning session/node routing.
  Cancellation or transport loss can leave the transaction outcome UNKNOWN.
- `stream.cancel()` cancels a call; generated RPCs also accept transport deadlines
  and call options. Do not configure SQL/transaction replay from status alone.
- A gRPC `ServiceError` exposes metadata. Rich errors arrive in
  `grpc-status-details-bin`, a serialized `google.rpc.Status` containing an Any
  with type URL `type.googleapis.com/kubling.v1.KublingError`. Decode that
  envelope with a compatible status binding, then decode its detail using the
  exported `KublingError`. Errors may lack rich details; do not infer retry
  safety from their absence or classify by text.

Use `lob.readLob(...)` as a readable stream and `lob.writeLob(callback)` as a
writable stream. For uploads, write one start message followed by contiguous
chunks, respect stream backpressure and advertised bounds, then call `end()`.
Use the returned reference only after the final successful callback. LOB IDs
are session-scoped and require the owning node, authentication and affinity.

The [client contract](../docs/client-contract-v1.md) defines the complete
behavior. Package tests use a local gRPC fixture and frozen wire descriptors;
they do not establish feature support in a deployed engine.

## Build and validate

From `sdk-js/`:

```sh
npm ci --ignore-scripts
npm run build
npm test
mkdir -p artifacts
npm pack --ignore-scripts --pack-destination artifacts
npm run test:package
```

`npm run build` invokes the canonical `../generate.sh js`, compiles CommonJS and
ESM outputs, and stages the canonical schema, feature registry and license in
the package. Generated sources and staging directories are ignored by Git.
The Buf plugin and runtime/compiler dependencies are pinned; `package-lock.json`
is committed.

`test:package` installs the tarball into a temporary consumer outside the
checkout with lifecycle scripts disabled. It runs the contract/transport suite
and compiles ESM and CommonJS TypeScript consumers against the installed package.
It requires registry access to install the public runtime/test dependencies.
Remove stale tarballs before producing a different version.

See [release requirements](../docs/releases.md) for the coordinated publication
and npm configuration. Package name availability does not establish ownership of
the npm scope.
