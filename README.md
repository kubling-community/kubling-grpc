# Kubling gRPC

The official language-neutral communication protocol for Kubling.

Kubling is a federated SQL engine that provides a unified view across whatever datasource that can be represented as tuples.

Kubling gRPC provides a modern, language-neutral protocol designed for cloud-native applications, infrastructure automation, edge computing, and AI-driven operational systems.

This repository contains the official Protocol Buffer definitions together with the reference SDKs maintained by the Kubling project.

## Why gRPC?

Kubling gRPC extends the platform to any language supporting Protocol Buffers and gRPC, allowing applications to execute SQL queries, perform transactional operations, and interact with Kubling using a consistent API regardless of the implementation language.

## Features

- SQL query execution
- Streaming result sets
- Negotiated result completeness and structured execution warnings with typed roles
- Transactions
- Session management
- Strongly typed values
- Generated keys
- TLS and plaintext connectivity
- Language-neutral Protocol Buffers contract

## Protocol

The Protocol Buffers definitions are the source of truth.

```
proto/kubling/v1/
```

Any language supporting Protocol Buffers can generate client stubs from this canonical module.

The additive protocol 1.2 is described in [the client contract](docs/client-contract-v1.md),
with [compatibility rules](docs/compatibility.md) and [conformance scenarios](docs/conformance.md).
Generated definitions do not imply server support: clients must verify capabilities.
Released schemas are available from
[`buf.build/kubling/kubling-grpc`](https://buf.build/kubling/kubling-grpc).

## Official SDKs

| Language | Status |
|---|---|
| Go | Official SDK with high-level helpers |
| Java | Official generated client published to Maven Central |
| Python | Official generated client published to PyPI |
| Node.js / TypeScript | Generated JavaScript clients and TypeScript declarations packaged for npm |
| Rust | Feature constants only; SDK not published |

The Go SDK is the primary maintained SDK and provides a high-level API that abstracts the underlying gRPC protocol.

Java, Python and Node.js expose generated messages, stubs and feature constants.
See the [Java client](sdk-java/README.md), [Python client](sdk-python/README.md),
[Node.js client](sdk-js/README.md) and [build/publication guide](docs/releases.md).
Package availability is established
by a completed registry release, not by the presence of a workflow.

See the [Go SDK README](sdk-go/README.md).

## Code Generation

This repository uses Buf.

Generate all bindings from the repository root:

```bash
./generate.sh
```

Use `./generate.sh go`, `java`, `python` or `js` to generate a single language. Direct
`buf generate` uses the root Go template. Java and Python builds run generation
automatically and package the resulting sources; those outputs are ignored by
Git. Node.js builds generate TypeScript and package compiled CommonJS/ESM code
with declarations. Go generated code remains versioned for module consumers.

The bootstrap script installs the required tooling automatically.

Feature names are defined once in `protocol/features.json`. The generation script
also produces shared constants for Go, Rust, Python, Java and Node.js (requires Python 3).
Check previously generated constants with `python3 tools/generate_features.py --check`;
use `--language go` (or `rust`, `java`, `python`, `js`) to check just one language.
The registry also defines request activation and output acceptance. Portable
semantic cases are in [protocol/conformance](protocol/conformance/README.md);
run their reference checks with `python3 -B -m unittest discover -s tools/tests -v`.

Protocol and official SDK releases use one shared version. For `X.Y.Z`, BSR and
the `proto/`, `sdk-go/`, `sdk-java/`, `sdk-python/` and `sdk-js/` tags all use `vX.Y.Z` and
come from the same source commit. See the [versioning policy](docs/versioning.md).

## License

Apache License 2.0
