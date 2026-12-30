import {
  getCommonFunctionInputFields,
  getFunctionInputVariants,
} from "./functionInput";
import type { ClientServerFunction, ValidatedColumnInfo } from "./index";
import type { JobControlBinding, JobControlFunctionMetadata } from "./jobControl";
import type { JSONB } from "./JSONBSchemaValidation/JSONBSchema";

/** Returns one row action per matching lookup argument on this table. */
export const getRowActions = (
  methods: Record<string, RowActionMethod>,
  table: {
    name: string;
    columns: readonly Pick<ValidatedColumnInfo, "name" | "select">[];
  },
) => {
  const actions: RowAction[] = [];
  for (const [methodName, method] of Object.entries(methods)) {
    const lookups = getRowActionLookups(method);
    for (const [argName, lookup] of Object.entries(lookups)) {
      if (
        typeof lookup !== "object" ||
        (lookup.type !== "RowLookup" && lookup.type !== "ValueLookup") ||
        lookup.table !== table.name ||
        (lookup.type === "ValueLookup" &&
          !table.columns.some(
            (column) => column.name === lookup.column && column.select,
          ))
      ) {
        continue;
      }
      const primaryKeyOnly = !!method.jobControl && lookup.type === "RowLookup";
      actions.push({ methodName, argName, lookup, primaryKeyOnly });
    }
  }
  return actions;
};

export type RowAction = {
  methodName: string;
  argName: string;
  lookup: JSONB.RowLookup | JSONB.ValueLookup;
  primaryKeyOnly: boolean;
};

export type RowActionMethod = Pick<ClientServerFunction, "inputSchema"> & {
  jobControl?: JobControlBinding | JobControlFunctionMetadata;
};

/* A job control can bind either lookup before choosing an operation. */
const getRowActionLookups = ({
  inputSchema = {},
  jobControl,
}: RowActionMethod) => {
  if (!jobControl) {
    return getCommonFunctionInputFields(inputSchema);
  }
  let row: JSONB.FieldType | undefined;
  let jobId: JSONB.FieldType | undefined;
  for (const fields of getFunctionInputVariants(inputSchema)) {
    row ??= fields.row;
    jobId ??= fields.jobId;
  }
  return { row, jobId };
};
