import type { JSONB } from "./JSONBSchemaValidation/JSONBSchema";
import { jobsTableIdColumn, type JobRecord } from "./jobTable";
import { reverseJoinOn, type ParsedJoinPath } from "./util";

export type JobStatus = JobRecord["status"];

/** Start new work or retry failed/cancelled work; rerun succeeded work; cancel pending/running work. */
export const JOB_CONTROL_OPERATIONS = [
  "startOrRetry",
  "rerun",
  "cancel",
] as const;
export type JobControlOperation = (typeof JOB_CONTROL_OPERATIONS)[number];

export type JobControlFunctionMetadata = {
  jobName: string;
  /** A string fixes the operation. An array requires the caller to select one. */
  operation:
    | JobControlOperation
    | readonly [JobControlOperation, ...JobControlOperation[]];
};

export type JobControlBinding = {
  jobName: string;
  jobsTableName: string;
  sourceRow: { table: string; jobIdColumn: string } | undefined;
  operations: Partial<Record<JobControlOperation, readonly JobStatus[]>>;
};

export const getJobJoinPaths = (
  jobsTableName: string,
  sourceRow: NonNullable<JobControlBinding["sourceRow"]>,
) => {
  const on = [{ [sourceRow.jobIdColumn]: jobsTableIdColumn }];
  return {
    toJob: { table: jobsTableName, on },
    toSourceRow: { table: sourceRow.table, on: reverseJoinOn(on) },
  } satisfies { toJob: ParsedJoinPath; toSourceRow: ParsedJoinPath };
};

export const getJobControlInputOperations = (
  fields: JSONB.ObjectType["type"],
): readonly unknown[] | undefined => {
  const operation = fields.operation;
  return operation && typeof operation !== "string" && !operation.optional ?
      operation.enum
    : undefined;
};
