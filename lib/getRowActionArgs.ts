import {
  getPrimaryKeyColumnNames,
  getPrimaryKeyValues,
} from "./getPrimaryKeyColumns";
import type { RowAction } from "./getRowActions";
import type { ColumnInfo } from "./index";

type RowLookupColumn = Pick<ColumnInfo, "name" | "is_pkey">;

export const getRowActionArgs = ({
  action: { argName, lookup },
  row,
  table,
}: {
  action: RowAction;
  row: Record<string, unknown>;
  table: { columns: readonly RowLookupColumn[] };
}) => {
  if (lookup.type === "ValueLookup") {
    return { [argName]: row[lookup.column] };
  }
  return { [argName]: getRowLookupValue(row, table.columns) };
};

export const getRowLookupValue = (
  row: Record<string, unknown>,
  columns: readonly RowLookupColumn[],
) => {
  const key = getPrimaryKeyValues(row, getPrimaryKeyColumnNames(columns));
  if (!key) {
    throw new Error("RowLookup requires the complete primary key");
  }
  return key;
};
