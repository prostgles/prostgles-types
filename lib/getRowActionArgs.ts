import type { RowAction } from "./getRowActions";
import type { DBSchemaTable } from "./index";
import { isLookupPrimitive } from "./JSONBSchemaValidation/JSONBSchemaValidation";
import { pickKeys } from "./util";

export const getRowActionArgs = ({
  action: { argName, lookup, primaryKeyOnly },
  row,
  table,
}: {
  action: RowAction;
  row: Record<string, unknown>;
  table: Pick<DBSchemaTable, "columns">;
}) => {
  if (lookup.type === "ValueLookup") {
    return { [argName]: row[lookup.column] };
  }
  /* Job controls reload the row by primary key. Other fields may be stale. */
  const columns =
    primaryKeyOnly ?
      table.columns.filter((column) => column.is_pkey)
    : table.columns;
  return { [argName]: getRowLookupValue(row, columns) };
};

export const getRowLookupValue = (
  row: Record<string, unknown>,
  columns: DBSchemaTable["columns"],
) =>
  pickKeys(
    row,
    columns
      .filter(
        ({ name, select, filter }) =>
          select && filter && isLookupPrimitive(row[name]),
      )
      .map(({ name }) => name),
  );
