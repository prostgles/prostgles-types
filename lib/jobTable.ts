import type {
  ManagedTableSchema,
  TableInsertRowFromTableConfig,
  TableRowFromTableConfig,
} from "./tableRowFromColumnDefinitions";

const shared = {
  parent_job_id: {},
  target_table: {},
  user_id: {},
  initiated_by: {},
  run_as: {},
  occurrence: {},
  checkpoint: {},
  progress_message: {},
  progress_numeric: {},
  logs: {},
  warnings: {},
  started_at: {},
  backoff: { enum: ["fixed", "exponential"] },
  reason: { enum: ["trigger", "rerun"] },
} as const;

export const jobsTableIdColumn = "id" satisfies keyof JobRecord;

export const jobTableSchema = {
  columns: {
    id: "UUID PRIMARY KEY",
    /** Run that enqueued this job, including through a row mutation. */
    parent_job_id: "UUID",
    job_name: "TEXT NOT NULL",
    target_table: "TEXT",
    target_row_pkey: "JSONB NOT NULL",
    params: "JSONB NOT NULL",
    user_id: "UUID",
    /** Original caller across delegated jobs. Null for automated or pre-audit jobs. */
    initiated_by: "UUID",
    /** User whose permissions applied to the latest attempt. Null for system access. */
    run_as: "UUID",
    /**
     * Scheduled cron time, rounded to a minute (five fields) or second (six fields).
     * Together with job_name, prevents duplicate scheduling across workers and restarts.
     * Null for row-triggered jobs and manual reruns.
     */
    occurrence: "TIMESTAMPTZ",
    reason: "TEXT NOT NULL DEFAULT 'trigger'",
    status: "TEXT NOT NULL DEFAULT 'pending'",
    /** Executions excluding attempts released during graceful shutdown. */
    attempts: "INTEGER NOT NULL DEFAULT 0",
    /** Stalled executions are excluded from the failure retry budget. */
    stalled_count: "INTEGER NOT NULL DEFAULT 0",
    max_attempts: "INTEGER NOT NULL",
    max_stalled_count: "INTEGER NOT NULL DEFAULT 3",
    delay_ms: "DOUBLE PRECISION NOT NULL",
    backoff: "TEXT NOT NULL",
    cancel_requested: "BOOLEAN NOT NULL DEFAULT FALSE",
    checkpoint: "JSONB",
    has_checkpoint: "BOOLEAN NOT NULL DEFAULT FALSE",
    progress_message: "TEXT",
    progress_numeric: {
      nullable: true,
      jsonbSchema: { type: { done: "number", total: "number" } },
    },
    /** Recent timestamped messages across attempts, oldest first. */
    logs: "TEXT[]",
    /** Non-fatal messages from the latest attempt, in reporting order. */
    warnings: "TEXT[]",
    error: "JSONB",
    output: "JSONB",
    /** Dependent job names still to start after success. Null once all have been attempted. */
    child_jobs: "TEXT[]",
    /**
     * Same-row jobs waiting for descendants to settle. Empty while those follow-ups
     * are being dispatched or running. Null once the row is free for the next run.
     */
    after_tree_jobs: "TEXT[]",
    run_at: "TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()",
    lease_token: "UUID",
    locked_until: "TIMESTAMPTZ",
    created_at: "TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()",
    /** Latest attempt start; null while queued or for jobs predating this column. */
    started_at: "TIMESTAMPTZ",
    finished_at: "TIMESTAMPTZ",
  },
  check: {
    $or: [
      { ...shared, status: "pending", error: {} },
      {
        ...shared,
        status: "running",
        error: {},
        lease_token: { $ne: null },
        locked_until: { $ne: null },
      },
      {
        ...shared,
        status: "succeeded",
        output: {},
        child_jobs: {},
        after_tree_jobs: {},
        finished_at: { $ne: null },
      },
      {
        ...shared,
        status: "failed",
        error: { $ne: null },
        finished_at: { $ne: null },
      },
      { ...shared, status: "cancelled", error: {}, finished_at: { $ne: null } },
    ],
  },
} as const satisfies ManagedTableSchema;

export type JobValue =
  | null
  | string
  | number
  | boolean
  | readonly JobValue[]
  | { readonly [key: string]: JobValue };
type JobValues = {
  target_row_pkey: Record<string, JobValue>;
  params: Record<string, JobValue>;
  checkpoint: JobValue | null;
  error: JobValue;
  output: JobValue;
};
export type JobRecord = TableRowFromTableConfig<
  typeof jobTableSchema,
  JobValues
>;
export type JobInsertRecord = TableInsertRowFromTableConfig<
  typeof jobTableSchema,
  JobValues
>;
