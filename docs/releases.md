# Protocol and client releases

Go, Java, Python and Node.js are official client artifacts generated from the canonical
protocol. Go also retains its existing higher-level helpers for the legacy RPCs.
Generated bindings expose the protocol; they do not imply that an engine
supports every feature. The protocol and official clients follow the
[unified versioning policy](versioning.md): every complete release train uses
one version and one source commit.

## Generated source policy

| Output | Versioned in Git | Published |
|---|---|---|
| Canonical protos and feature registry | Yes | Included in Java/Python/Node.js packages |
| Go bindings and feature constants | Yes | Go module consumers build directly from Git |
| Java bindings and feature constants | No | Binary, sources and Javadoc JARs |
| Python bindings and feature constants | No | Wheel and sdist |
| Node.js bindings and feature constants | No | npm tarball with CommonJS, ESM and TypeScript declarations |
| Rust feature constants | Yes | No crate or binding pipeline yet |

`generate.sh` accepts `all`, `go`, `java`, `python` or `js`. Each language has pinned
Buf plugins; Java, Python and Node.js outputs are cleaned before generation. Java's
Maven `generate-sources` phase and Python's PEP 517 backend invoke this pipeline.
Python sdists include generated sources and build without external generators.
Node.js builds invoke the same pipeline before TypeScript compilation. Its
lockfile is versioned; generated TypeScript, compiled JavaScript, and staged
canonical protos/registry/license remain ignored. Registry installs require
neither Buf nor protoc.

## Protocol releases

The canonical module is `buf.build/kubling/kubling-grpc`. Pushes to `main` that
change the schema update its `main` label. Versioned releases are run manually
from the main branch and publish both `main` and a versioned BSR label
`vMAJOR.MINOR.PATCH`; the matching immutable Git tag is
`proto/vMAJOR.MINOR.PATCH`. The workflow rejects reuse of that tag. Go, Java,
Python and Node.js publish the same version from the same release commit.

Before publishing, the workflow builds and lints the module and checks it for
breaking changes against the currently published `main` label. The Go workflow
regenerates its checked-in bindings and fails if they differ from Git. Java,
Python and Node.js regenerate during their package builds. A protocol change is
releasable only after all official SDK validations pass for the same commit.

| Package | Coordinates | Runtime floor |
|---|---|---|
| Go | `github.com/kubling-community/kubling-grpc/sdk-go` | Go 1.25 |
| Java | `com.kubling:kubling-grpc` | Java 21, protobuf-java 4.36.1, gRPC 1.84.0 |
| Python | `kubling-grpc`, imports `kubling.v1` / `kubling.features` | Python 3.10, protobuf 7.36.1, grpcio 1.84.0 |
| Node.js | `@kubling/grpc` | Node.js 22, @grpc/grpc-js 1.14.7, @bufbuild/protobuf 2.17.0 |

Java uses matching generator/runtime versions. Python declares compatible
runtime ranges with these lower bounds; its optional `status` extra installs
the rich-status helper. Update pins and bounds together and run the package
checks whenever generators change.

Node.js uses ts-proto 2.23.8 and TypeScript 5.9.3. Its installed-package matrix
covers Node.js 22 and 24, CommonJS/ESM imports, TypeScript declarations, exact
64-bit values, field presence, frozen 1.1.1 wire compatibility and local gRPC
streaming/cancellation/LOB/error metadata. The package supplies generated
bindings, not an automatic Execute state-machine validator or browser transport.

## CI and local validation

Pull requests and pushes to main regenerate, build and test the Go SDK and build
the Java/Python/Node.js packages without publishing. Every workflow validates the
root `VERSION` against Java, Python, Node.js and its npm lockfile. Release tags
require all five coordinated tags to point to the same commit on main. Java compiles and
runs tests with Oracle GraalVM 25 and produces Java 21 bytecode. CI checks both
the build JDK and effective Maven compiler release, then inspects the packaged
class versions. The build uses Maven 3.9.0 and Maven Wrapper 3.2.0. Python builds
an sdist and then a wheel from that sdist, and installs/tests both distributions
outside the source tree on Python 3.10 and 3.14. Validation jobs need no publishing
credentials during validation. Package workflows check the contract against the
released `proto/v1.2.0` baseline. Node.js tests install the same tarball on each
supported runtime with lifecycle scripts disabled and compile both TypeScript
module formats outside the checkout.

```sh
bash tools/check_java_build.sh
./mvnw --batch-mode --no-transfer-progress -f sdk-java/pom.xml clean verify
python3 tools/check_packages.py java
python -m pip install -r sdk-python/requirements-build.txt
python -m build sdk-python
python -m twine check --strict sdk-python/dist/*
python tools/check_packages.py python
cd sdk-js
npm ci --ignore-scripts
npm run build
mkdir -p artifacts
npm pack --ignore-scripts --pack-destination artifacts
npm run test:package
cd ..
python3 tools/check_packages.py js
```

Use a fresh virtual environment to install the wheel and run
`python -m unittest discover -s /absolute/path/to/sdk-python/tests -v` from a
directory outside the checkout. Remove stale `sdk-python/dist` outputs before
building a new version. Checks against real engine versions remain a separate
requirement for claiming runtime feature support.

## Registry configuration

Configure these GitHub Actions secrets before publication. Java accepts
repository or organization secrets. Python uses its `pypi` environment.

| Scope | Secrets |
|---|---|
| Java repository / organization | `MAVEN_CENTRAL_USERNAME`, `MAVEN_CENTRAL_PASSWORD`, `MAVEN_GPG_PRIVATE_KEY`, `MAVEN_GPG_PASSPHRASE` |
| `pypi` | `PYPI_API_TOKEN` |
| `npm` | None; npm Trusted Publishing uses OIDC |

`DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` are optional and unrelated to
publication. When both are configured, trusted workflows authenticate public
image pulls to avoid consuming the anonymous quota shared by GitHub-hosted
runners. Without them, including on pull requests from forks, the Docker-backed
contract tests still run with anonymous public pulls. Authentication failures
also fall back to anonymous pulls. If configured, use a read-only Docker Hub
access token rather than an account password.

Central credentials are a **Central Portal user token**, not an account password
or an old OSSRH token. The account must own the `com.kubling` namespace. Use an
ASCII-armored signing key whose public key is discoverable by Central. The
Bouncy Castle signer reads the private key and passphrase directly from job
environment variables. The release profile signs the POM and JARs, supplies sources/Javadoc/checksums, and
waits for Central to report the publication complete.

The PyPI token must permit publishing `kubling-grpc`; confirm the project name
is available or owned by the publisher before its first release. The current
workflow accepts that token. Trusted Publishing is an alternative: register
`kubling-community/kubling-grpc`, workflow `python.yml`, environment `pypi` with
PyPI, replace the password input with OIDC, grant `id-token: write` only to the
publish job, and enable attestations. Never store credentials in this repository.

Before the first Node.js publication, confirm ownership of the `@kubling` npm
scope and availability of `@kubling/grpc`. A registry 404 establishes availability,
not ownership.

Node.js CI publication uses npm Trusted Publishing without an npm token secret.
In the package settings, add separate GitHub Actions trusted publishers for
organization `kubling-community`, repository `kubling-grpc`, workflow filenames
`release.yml` and `js.yml`, and environment `npm`. Allow `npm publish` for both;
stage-only permission does not permit the current direct-publication jobs.
Those jobs grant `id-token: write`, use Node.js 24 with an OIDC-capable npm CLI,
and publish the tested tarball with provenance. PR validation needs no
publication credentials. A new trusted publisher must successfully publish
within 48 hours or be recreated before use.

For a package that does not yet exist, npm requires a separate first-publication
step before its trusted publishers can be configured. Follow the
[first npm release procedure](#first-npm-release) with the same release commit
and shared version. The train's explicit `npm_first_publish` mode verifies that
the interactive publication matches the tested tarball instead of publishing
that version again.

## Check signing credentials before release

Run **Java signing check** manually on the intended branch after configuring the
two GPG secrets. Once the workflow is on main, it can also be launched with:

```sh
gh workflow run java-signing.yml --ref main
```

The check builds and tests with GraalVM 25, runs the same Maven release profile
through `verify`, and signs the POM, binary, sources and Javadoc JARs. It disables
agent passphrase fallback so the configured secrets must work together. A fresh
GPG keyring retrieves the public key from `keyserver.ubuntu.com` and verifies all
four signatures. No package is uploaded and no release tag is required. This
check validates signing credentials and public-key discoverability; registry
token permissions are exercised during publication.

## Publish an approved version

1. Choose one `X.Y.Z` for the complete release train. Put it in `VERSION`, the
   Java POM, Python metadata, Node.js manifest/lockfile and public examples.
2. Merge the release commit to `main` only after the ordinary Go, Java, Python and Node.js
   workflows pass.
3. After approval to publish, run **Release train** once from `main` with the
   exact `X.Y.Z` and `publish=true`. The run validates every SDK before publishing
   BSR, atomically creates all five tags, uploads Maven/PyPI/npm packages,
   verifies the public registries and creates one coordinated GitHub Release.
   `publish=false` is optional validation only; a second run repeats validation.
   For a new npm package, complete the [first npm release procedure](#first-npm-release)
   and set `npm_first_publish=true` for this run.
4. Confirm the Go module independently through the public proxy, for example:

   ```sh
   GOPROXY=https://proxy.golang.org go list -m \
     github.com/kubling-community/kubling-grpc/sdk-go@v1.3.0
   ```

5. Verify BSR, Maven Central, PyPI and npm independently. Announce the train only
   after every required artifact resolves at `X.Y.Z`.

The Java publish job regenerates, tests, packages and signs the tagged sources
before deployment. Python uploads the exact distributions from the tested build
job. Node.js likewise publishes the exact tarball tested on both Node.js lines,
without rebuilding in the publish job. Language-specific manual workflows can
recover a missing Java, Python or npm publication after a partial train. Check
every registry before recovering a failed or partly completed publication. The
train remains incomplete until all artifacts are verified; versions and tags
must never be replaced or silently skipped.

## First npm release

1. After the approved release commit is merged, wait for the ordinary SDK
   checks to pass. Identify the successful **Node.js client** run on `main`
   built from that exact commit. Use its tested `js-distribution` artifact;
   do not rebuild or publish a placeholder version.
2. After publication is explicitly approved, run the following from the release
   checkout, replacing `RUN_ID` with that run's ID. Complete the interactive npm
   login and 2FA confirmation in the browser:

   ```sh
   npm_release_version="$(cat VERSION)"
   npm_artifact_dir="$(mktemp -d)"
   gh run download RUN_ID --name js-distribution --dir "${npm_artifact_dir}"
   npm login --auth-type=web
   npm publish "${npm_artifact_dir}/kubling-grpc-${npm_release_version}.tgz" \
     --ignore-scripts --access public
   ```

   This initial interactive publication does not generate npm OIDC provenance.
3. Run **Release train** from the same commit on `main` with the shared version,
   `publish=true` and `npm_first_publish=true`. Its npm job inspects the tarball
   and compares its SHA-512 integrity with the public registry's metadata. A
   missing version, different package, different tarball or registry error fails
   the job. The train announces the release only after every SDK is verified.
4. Configure the trusted publishers before the next automated publication,
   within npm's 48-hour validation window. Leave `npm_first_publish=false` for
   subsequent trains; those publish the tested tarball through OIDC.

References: [gRPC Java generation](https://github.com/grpc/grpc-java#generated-code),
[Central requirements](https://central.sonatype.org/publish/requirements/),
[Central publishing plugin](https://central.sonatype.org/publish/publish-portal-maven/),
[gRPC Node.js](https://github.com/grpc/grpc-node),
[ts-proto](https://github.com/stephenh/ts-proto),
[npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/),
[PyPA publishing workflow](https://packaging.python.org/en/latest/guides/publishing-package-distribution-releases-using-github-actions-ci-cd-workflows/).
