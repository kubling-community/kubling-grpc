import {
  ExecuteRequest, ExecutionEnd, ExecutionCompleteness, KublingWarning, KublingError,
  QueryServiceClient, LobServiceClient, Value, ValueType, TypeDescriptor,
  WarningRole, PARTIAL_RESULTS_V1, credentials,
} from "@kubling/grpc";
import { GENERIC_EXECUTE_V1 } from "@kubling/grpc/features";
import { Parameter } from "@kubling/grpc/kubling/v1/command";

const value: Value = { kind: { $case: "longValue", value: 9007199254740993n } };
// @ts-expect-error The public message type must not accept a JS number for int64.
const unsafe: Value = { kind: { $case: "longValue", value: 9007199254740993 } };
const parameter: Parameter = Parameter.create({ value,
  declaredType: TypeDescriptor.create({ type: ValueType.VALUE_TYPE_LONG }) });
const request = ExecuteRequest.create({ params: [parameter], allowPartialResults: true,
  acceptedFeatures: [GENERIC_EXECUTE_V1, PARTIAL_RESULTS_V1] });
const warning = KublingWarning.create({ vendorCode: 0, occurrenceCount: 1n,
  role: WarningRole.WARNING_ROLE_PARTIAL_RESULT_CAUSE });
const end = ExecutionEnd.create({ completeness: ExecutionCompleteness.EXECUTION_COMPLETENESS_PARTIAL,
  warnings: [warning] });
const detail = KublingError.create({ sqlExecuted: false });
const vendor: number | undefined = warning.vendorCode;
const executed: boolean | undefined = detail.sqlExecuted;
const omitted: bigint = end.omittedWarningCount;
const query = new QueryServiceClient("localhost:1", credentials.createInsecure());
const lob = new LobServiceClient("localhost:1", credentials.createInsecure());
if (false) {
  query.execute(request).on("data", (response) => {
    if (response.event?.$case === "executionEnd") {
      const count: bigint = response.event.value.resultCount;
      void count;
    }
  });
  lob.writeLob((error, response) => { void error; void response.reference; }).end();
}
query.close();
lob.close();
void unsafe; void vendor; void executed; void omitted;
