import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { loadFileDescriptorSetFromBuffer } from "@grpc/proto-loader";
import * as sdk from "@kubling/grpc";
import * as features from "@kubling/grpc/features";

const roundTrip = (type, input = {}) => type.decode(type.encode(type.create(input)).finish());

test("ESM, CommonJS and module subpaths expose messages, clients and features", async () => {
  const cjs = createRequire(import.meta.url)("@kubling/grpc");
  const values = await import("@kubling/grpc/kubling/v1/value");
  assert.equal(features.GENERIC_EXECUTE_V1, "generic_execute_v1");
  assert.equal(features.PARTIAL_RESULTS_V1, "partial_results_v1");
  assert.deepEqual(cjs.ExecuteRequest.encode(cjs.ExecuteRequest.create()).finish(),
    sdk.ExecuteRequest.encode(sdk.ExecuteRequest.create()).finish());
  assert.equal(values.ValueType.VALUE_TYPE_LONG, sdk.ValueType.VALUE_TYPE_LONG);
  for (const name of ["SessionServiceClient", "QueryServiceClient", "LobServiceClient"]) {
    assert.equal(typeof sdk[name], "function");
    assert.equal(typeof cjs[name], "function");
  }
});

test("all feature constants come from the packaged canonical registry", () => {
  const manifest = createRequire(import.meta.url).resolve("@kubling/grpc/package.json");
  const registry = JSON.parse(readFileSync(new URL("features.json", pathToFileURL(manifest))));
  for (const { name } of registry.features) {
    assert.equal(features[name.toUpperCase()], name);
  }
  assert.equal(Object.keys(features).length, registry.features.length);
});

test("typed null, absent value, false and zero remain distinct", () => {
  const typed = roundTrip(sdk.Parameter, {
    value: { kind: { $case: "nullValue", value: {} } },
    declaredType: { type: sdk.ValueType.VALUE_TYPE_STRING },
  });
  assert.equal(typed.value.kind.$case, "nullValue");
  assert.equal(typed.declaredType.type, sdk.ValueType.VALUE_TYPE_STRING);
  assert.equal(roundTrip(sdk.Parameter).value, undefined);
  assert.equal(roundTrip(sdk.Parameter).declaredType, undefined);
  assert.deepEqual(roundTrip(sdk.Value, { kind: { $case: "booleanValue", value: false } }).kind,
    { $case: "booleanValue", value: false });
  assert.deepEqual(roundTrip(sdk.UpdateCount, { value: { $case: "affectedRows", value: 0n } }).value,
    { $case: "affectedRows", value: 0n });
  assert.equal(roundTrip(sdk.UpdateCount).value, undefined);
});

test("signed and unsigned 64-bit values retain all bits", () => {
  for (const value of [-(1n << 63n), -1n, 0n, (1n << 53n) + 1n, (1n << 63n) - 1n]) {
    assert.equal(roundTrip(sdk.Value, { kind: { $case: "longValue", value } }).kind.value, value);
  }
  const maximum = (1n << 64n) - 1n;
  assert.equal(roundTrip(sdk.ProtocolLimits, { maxLobBytes: maximum }).maxLobBytes, maximum);
  assert.equal(roundTrip(sdk.ExecutionEnd, { resultCount: maximum }).resultCount, maximum);
  assert.throws(() => roundTrip(sdk.Value, { kind: { $case: "longValue", value: 1n << 63n } }));
  assert.throws(() => roundTrip(sdk.ProtocolLimits, { maxLobBytes: -1n }));
});

test("decimal, arbitrary integer and local temporal strings are lossless", () => {
  for (const [kind, value] of [
    ["bigintegerValue", "1234567890123456789012345678901234567890"],
    ["bigdecimalValue", "12345678901234567890.123456789000"],
    ["dateValue", "2026-01-02"],
    ["timeValue", "12:34:56.123456789"],
    ["timestampValue", "2026-01-02T12:34:56.123456789"],
  ]) {
    assert.equal(roundTrip(sdk.Value, { kind: { $case: kind, value } }).kind.value, value);
  }
  assert.equal(roundTrip(sdk.TypeDescriptor, {
    type: sdk.ValueType.VALUE_TYPE_BIGDECIMAL, precision: 38, scale: 0,
  }).scale, 0);
  assert.equal(roundTrip(sdk.TypeDescriptor).scale, undefined);
});

test("arrays, binary values, spatial presence and LOB references round-trip", () => {
  const array = roundTrip(sdk.Value, { kind: { $case: "arrayValue", value: {
    elementType: { type: sdk.ValueType.VALUE_TYPE_LONG },
    elements: [
      { kind: { $case: "longValue", value: 9007199254740993n } },
      { kind: { $case: "nullValue", value: {} } },
    ],
  } } });
  assert.equal(array.kind.value.elements[0].kind.value, 9007199254740993n);
  assert.equal(array.kind.value.elements[1].kind.$case, "nullValue");
  const nested = roundTrip(sdk.TypeDescriptor, { type: sdk.ValueType.VALUE_TYPE_ARRAY,
    elementType: { type: sdk.ValueType.VALUE_TYPE_ARRAY,
      elementType: { type: sdk.ValueType.VALUE_TYPE_STRING } } });
  assert.equal(nested.elementType.elementType.type, sdk.ValueType.VALUE_TYPE_STRING);
  const bytes = Buffer.from([0, 127, 128, 255]);
  assert.deepEqual(roundTrip(sdk.Value, { kind: { $case: "varbinaryValue", value: bytes } }).kind.value, bytes);
  const spatial = roundTrip(sdk.SpatialValue, { wkb: bytes, srid: 4326, crs: "EPSG:4326" });
  assert.equal(spatial.srid, 4326);
  assert.equal(spatial.crs, "EPSG:4326");
  assert.equal(roundTrip(sdk.SpatialValue).srid, undefined);
  const reference = roundTrip(sdk.LobReference, { lobId: "test-lob", sizeBytes: 0n,
    type: sdk.ValueType.VALUE_TYPE_BLOB, sessionId: "test-session", expiresAtUnixMs: 1800000000000n });
  assert.equal(reference.sizeBytes, 0n);
  assert.equal(reference.expiresAtUnixMs, 1800000000000n);
  assert.equal(roundTrip(sdk.LobReference).sizeBytes, undefined);
});

test("partial authorization, typed roles, optional context and omitted counts are exposed", () => {
  assert.equal(roundTrip(sdk.ExecuteRequest).allowPartialResults, false);
  assert.equal(roundTrip(sdk.ExecuteRequest, { allowPartialResults: true,
    acceptedFeatures: [features.PARTIAL_RESULTS_V1] }).allowPartialResults, true);
  const end = roundTrip(sdk.ExecutionEnd, {
    resultCount: 1n, completeness: sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_PARTIAL,
    omittedWarningCount: 3n,
    warnings: [{ stableCode: "TEST_SOURCE_OMITTED", message: "A logical source was omitted",
      role: sdk.WarningRole.WARNING_ROLE_PARTIAL_RESULT_CAUSE, occurrenceCount: 2n,
      sqlState: "01000", vendorCode: 0, context: { resultId: 1n, modelId: "test-model" },
      affectedResourceIds: ["resource-a"], omittedAffectedResourceIdCount: 4n }],
  });
  assert.equal(end.completeness, sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_PARTIAL);
  assert.equal(end.omittedWarningCount, 3n);
  assert.equal(end.warnings[0].role, sdk.WarningRole.WARNING_ROLE_PARTIAL_RESULT_CAUSE);
  assert.equal(end.warnings[0].vendorCode, 0);
  assert.equal(end.warnings[0].context.resultId, 1n);
  assert.equal(end.warnings[0].context.sourceId, undefined);
  assert.equal(end.warnings[0].omittedAffectedResourceIdCount, 4n);
  const general = roundTrip(sdk.ExecutionEnd, {
    completeness: sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_COMPLETE,
    warnings: [{ stableCode: "TEST_GENERAL", message: "A general diagnostic",
      role: sdk.WarningRole.WARNING_ROLE_GENERAL, occurrenceCount: 1n }],
  });
  assert.equal(general.completeness, sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_COMPLETE);
  assert.equal(roundTrip(sdk.KublingWarning).vendorCode, undefined);
  assert.equal(roundTrip(sdk.KublingWarning).context, undefined);
  const limits = roundTrip(sdk.ProtocolLimits,
    { maxWarningsPerExecution: 10, maxAffectedResourceIdsPerWarning: 20 });
  assert.equal(limits.maxWarningsPerExecution, 10);
  assert.equal(limits.maxAffectedResourceIdsPerWarning, 20);
});

test("structured errors preserve explicit false and vendor zero", () => {
  const detail = roundTrip(sdk.KublingError, {
    stableCode: "TEST_INVALID_PARAMETER", sqlState: "22023", vendorCode: 0, sqlExecuted: false,
    category: sdk.ErrorCategory.ERROR_CATEGORY_VALIDATION, retryability: sdk.Retryability.RETRYABILITY_NEVER,
  });
  assert.equal(detail.sqlExecuted, false);
  assert.equal(detail.vendorCode, 0);
  assert.equal(roundTrip(sdk.KublingError).sqlExecuted, undefined);
  assert.equal(roundTrip(sdk.KublingError).vendorCode, undefined);
});

test("unknown enum numbers survive binary decoding; unknown oneofs stay absent", () => {
  assert.equal(roundTrip(sdk.KublingWarning, { role: 999 }).role, 999);
  assert.equal(roundTrip(sdk.ExecutionEnd, { completeness: 999 }).completeness, 999);
  // Unknown field 99, length-delimited. It must not turn into null or a terminal event.
  const unknown = Buffer.from([0x9a, 0x06, 0x00]);
  assert.equal(sdk.Value.decode(unknown).kind, undefined);
  assert.equal(sdk.ExecuteResponse.decode(unknown).event, undefined);
});

test("frozen 1.1.1 serializers interoperate with the new bindings", () => {
  const baseline = process.env.KUBLING_BASELINE_DESCRIPTOR ?? fileURLToPath(
    new URL("../../sdk-go/tests/wire/testdata/released-v1.1.1.binpb", import.meta.url));
  const old = loadFileDescriptorSetFromBuffer(readFileSync(baseline), { keepCase: true, longs: String, oneofs: true });
  const execute = old["kubling.v1.QueryService"].Execute;
  const oldRequest = execute.requestDeserialize(sdk.ExecuteRequest.encode(sdk.ExecuteRequest.create({
    sql: "SELECT 1", capabilityId: "test-capability", allowPartialResults: true,
  })).finish());
  assert.equal(oldRequest.sql, "SELECT 1");
  assert.equal(oldRequest.capability_id, "test-capability");
  assert.equal(oldRequest.allow_partial_results, undefined);
  const decoded = sdk.ExecuteRequest.decode(execute.requestSerialize(oldRequest));
  assert.equal(decoded.allowPartialResults, false);
  const legacyEnd = sdk.ExecuteResponse.decode(execute.responseSerialize({ execution_end: { result_count: "1" } }));
  assert.equal(legacyEnd.event.$case, "executionEnd");
  assert.equal(legacyEnd.event.value.resultCount, 1n);
  assert.equal(legacyEnd.event.value.completeness, sdk.ExecutionCompleteness.EXECUTION_COMPLETENESS_UNSPECIFIED);
  assert.deepEqual(legacyEnd.event.value.warnings, []);
});
