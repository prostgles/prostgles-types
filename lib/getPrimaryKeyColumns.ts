import type { ColumnInfo } from "./index";
import { getKeys, isObject, pickKeys } from "./util";

export const getPrimaryKeyColumns = <
  Column extends Pick<ColumnInfo, "is_pkey">,
>(
  columns: readonly Column[],
) => columns.filter((column) => column.is_pkey);

export const getPrimaryKeyColumnNames = (
  columns: readonly Pick<ColumnInfo, "name" | "is_pkey">[],
) => getPrimaryKeyColumns(columns).map(({ name }) => name);

export const getPrimaryKeyValues = (
  row: unknown,
  primaryKey: readonly string[],
) => {
  if (!primaryKey.length || !isObject(row)) {
    return;
  }
  const values: Record<string, unknown> = pickKeys(row, primaryKey);
  return getKeys(values).length === primaryKey.length ? values : undefined;
};
