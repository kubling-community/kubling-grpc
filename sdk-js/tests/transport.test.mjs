import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { Server, ServerCredentials } from "@grpc/grpc-js";
import * as sdk from "@kubling/grpc";

async function serve(t, service, implementation, Client) {
  const server = new Server();
  t.after(() => server.forceShutdown());
  server.addService(service, implementation);
  const port = await new Promise((resolve, reject) => server.bindAsync(
    "127.0.0.1:0", ServerCredentials.createInsecure(), (error, port) => error ? reject(error) : resolve(port)));
  const client = new Client(`127.0.0.1:${port}`, sdk.credentials.createInsecure());
  t.after(() => client.close());
  return client;
}

test("generated method definitions preserve paths and streaming cardinality", () => {
  assert.equal(sdk.QueryServiceService.execute.path, "/kubling.v1.QueryService/Execute");
  assert.equal(sdk.QueryServiceService.execute.requestStream, false);
  assert.equal(sdk.QueryServiceService.execute.responseStream, true);
  assert.equal(sdk.QueryServiceService.query.responseStream, true);
  assert.equal(sdk.QueryServiceService.exec.responseStream, false);
  assert.equal(sdk.LobServiceService.readLob.responseStream, true);
  assert.equal(sdk.LobServiceService.writeLob.requestStream, true);
  assert.equal(sdk.LobServiceService.writeLob.responseStream, false);
});

test("Execute transports ordered events, partial warnings and metadata", { timeout: 10000 }, async (t) => {
  const client = await serve(t, sdk.QueryServiceService, {
    execute(call) {
      assert.equal(call.request.allowPartialResults, true);
      assert.equal(call.request.expiringToken, "test-token");
      assert.deepEqual(call.metadata.get("x-test-context"), ["test-context"]);
      for (const [kind, value] of [
        ["resultSetStart", { resultId: 1n, role: sdk.ResultSetRole.RESULT_SET_ROLE_QUERY,
          columns: [{ name: "value", type: sdk.ValueType.VALUE_TYPE_LONG }] }],
        ["resultRows", { resultId: 1n, rows: [{ values: [{ kind: { $case: "longValue", value: 9007199254740993n } }] }] }],
        ["resultSetEnd", { resultId: 1n, rowCount: 1n }],
        ["executionEnd", { resultCount: 1n, completeness: sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_PARTIAL,
          warnings: [{ stableCode: "TEST_SOURCE_OMITTED", message: "A logical source was omitted",
            role: sdk.WarningRole.WARNING_ROLE_PARTIAL_RESULT_CAUSE, occurrenceCount: 1n }] }],
      ]) call.write(sdk.ExecuteResponse.create({ event: { $case: kind, value } }));
      call.end();
    },
  }, sdk.QueryServiceClient);
  const metadata = new sdk.Metadata();
  metadata.set("x-test-context", "test-context");
  const stream = client.execute(sdk.ExecuteRequest.create({ expiringToken: "test-token", sql: "SELECT 1",
    capabilityId: "test-capability", acceptedFeatures: [sdk.PARTIAL_RESULTS_V1], allowPartialResults: true }), metadata);
  const finalStatus = once(stream, "status");
  const events = [];
  for await (const response of stream) events.push(response.event);
  assert.deepEqual(events.map((event) => event.$case), ["resultSetStart", "resultRows", "resultSetEnd", "executionEnd"]);
  assert.equal(events[1].value.rows[0].values[0].kind.value, 9007199254740993n);
  assert.equal(events[3].value.completeness, sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_PARTIAL);
  assert.equal((await finalStatus)[0].code, sdk.status.OK);
});

test("legacy unary/session and query methods remain callable", { timeout: 10000 }, async (t) => {
  const session = await serve(t, sdk.SessionServiceService, {
    login(call, callback) {
      assert.equal(call.request.vdbName, "test-vdb");
      callback(null, sdk.LoginResponse.create({ sessionId: "test-session", expiringToken: "test-token" }));
    },
  }, sdk.SessionServiceClient);
  const login = await new Promise((resolve, reject) => session.login(sdk.LoginRequest.create({ vdbName: "test-vdb" }),
    (error, response) => error ? reject(error) : resolve(response)));
  assert.equal(login.sessionId, "test-session");
  const client = await serve(t, sdk.QueryServiceService, {
    exec(_call, callback) { callback(null, sdk.ExecResponse.create({ affectedRows: 9007199254740993n })); },
    query(call) { call.write(sdk.QueryBatch.create({ columns: [{ name: "empty" }] })); call.end(); },
  }, sdk.QueryServiceClient);
  const update = await new Promise((resolve, reject) => client.exec(sdk.ExecRequest.create(),
    (error, response) => error ? reject(error) : resolve(response)));
  assert.equal(update.affectedRows, 9007199254740993n);
  const batches = [];
  for await (const batch of client.query(sdk.QueryRequest.create())) batches.push(batch);
  assert.equal(batches[0].columns[0].name, "empty");
  assert.deepEqual(batches[0].rows, []);
});

test("cancel reaches the server and preserves CANCELLED", { timeout: 10000 }, async (t) => {
  let cancelled;
  const serverCancelled = new Promise((resolve) => { cancelled = resolve; });
  const client = await serve(t, sdk.QueryServiceService, {
    execute(call) {
      call.on("cancelled", cancelled);
      call.write(sdk.ExecuteResponse.create({ event: { $case: "resultSetStart", value: { resultId: 1n } } }));
    },
  }, sdk.QueryServiceClient);
  const stream = client.execute(sdk.ExecuteRequest.create());
  const outcome = new Promise((resolve) => stream.on("error", resolve));
  stream.once("data", () => stream.cancel());
  assert.equal((await outcome).code, sdk.status.CANCELLED);
  await serverCancelled;
});

test("a terminal transport error is surfaced without replay", { timeout: 10000 }, async (t) => {
  let calls = 0;
  const client = await serve(t, sdk.QueryServiceService, {
    execute(call) {
      calls++;
      call.write(sdk.ExecuteResponse.create({ event: { $case: "resultSetStart", value: { resultId: 1n } } }),
        () => call.emit("error", { code: sdk.status.UNAVAILABLE, details: "test transport interruption" }));
    },
  }, sdk.QueryServiceClient);
  const stream = client.execute(sdk.ExecuteRequest.create());
  const events = [];
  stream.on("data", (response) => events.push(response.event.$case));
  const error = await new Promise((resolve) => stream.once("error", resolve));
  assert.equal(error.code, sdk.status.UNAVAILABLE);
  assert.equal(calls, 1);
  assert.equal(events.includes("executionEnd"), false);
});

test("rich error status bytes reach the caller through grpc-status-details-bin", { timeout: 10000 }, async (t) => {
  const detail = sdk.KublingError.create({ stableCode: "TEST_INVALID_PARAMETER", sqlExecuted: false,
    category: sdk.ErrorCategory.ERROR_CATEGORY_VALIDATION, vendorCode: 0 });
  // Encode the standard google.rpc.Status envelope with an Any carrying the canonical detail.
  const richStatus = Buffer.from(new BinaryWriter().uint32(8).int32(sdk.status.INVALID_ARGUMENT)
    .uint32(18).string("test validation error").uint32(26).fork()
    .uint32(10).string("type.googleapis.com/kubling.v1.KublingError")
    .uint32(18).bytes(sdk.KublingError.encode(detail).finish()).join().finish());
  const trailers = new sdk.Metadata();
  trailers.set("grpc-status-details-bin", richStatus);
  const client = await serve(t, sdk.QueryServiceService, {
    exec(_call, callback) { callback({ code: sdk.status.INVALID_ARGUMENT, details: "test error", metadata: trailers }); },
  }, sdk.QueryServiceClient);
  const error = await new Promise((resolve) => client.exec(sdk.ExecRequest.create(), resolve));
  assert.equal(error.code, sdk.status.INVALID_ARGUMENT);
  assert.deepEqual(error.metadata.get("grpc-status-details-bin"), [richStatus]);
});

test("LOB upload and download retain chunks, offsets and empty-length presence", { timeout: 10000 }, async (t) => {
  const client = await serve(t, sdk.LobServiceService, {
    writeLob(call, callback) {
      const parts = [];
      call.on("data", (request) => parts.push(request.part));
      call.on("end", () => {
        assert.deepEqual(parts.map((part) => part.$case), ["start", "chunk", "chunk"]);
        assert.equal(parts[0].value.sizeBytes, 4n);
        assert.deepEqual(parts.slice(1).map((part) => part.value.offset), [0n, 2n]);
        assert.deepEqual(Buffer.concat(parts.slice(1).map((part) => part.value.data)), Buffer.from("test"));
        callback(null, sdk.WriteLobResponse.create({ reference: { lobId: "test-lob",
          type: sdk.ValueType.VALUE_TYPE_BLOB, sizeBytes: 4n, expiresAtUnixMs: 1800000000000n } }));
      });
    },
    readLob(call) {
      assert.equal(call.request.length, 0n);
      call.write(sdk.ReadLobResponse.create({ offset: call.request.offset, endOfRead: true }));
      call.end();
    },
  }, sdk.LobServiceClient);
  const uploaded = new Promise((resolve, reject) => {
    const stream = client.writeLob((error, response) => error ? reject(error) : resolve(response));
    stream.write(sdk.WriteLobRequest.create({ part: { $case: "start",
      value: { type: sdk.ValueType.VALUE_TYPE_BLOB, sizeBytes: 4n } } }));
    stream.write(sdk.WriteLobRequest.create({ part: { $case: "chunk", value: { offset: 0n, data: Buffer.from("te") } } }));
    stream.write(sdk.WriteLobRequest.create({ part: { $case: "chunk", value: { offset: 2n, data: Buffer.from("st") } } }));
    stream.end();
  });
  assert.equal((await uploaded).reference.sizeBytes, 4n);
  const chunks = [];
  for await (const chunk of client.readLob(sdk.ReadLobRequest.create({ lobId: "test-lob", length: 0n }))) chunks.push(chunk);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].endOfRead, true);
  assert.equal(chunks[0].data.length, 0);
});
