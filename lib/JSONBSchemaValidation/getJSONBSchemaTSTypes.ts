import {
  getKeys,
  getObjectEntries,
  isObject,
  postgresToTsType,
  type ColumnInfo,
  type JSONB,
} from "..";
import { getFieldTypeObj } from "./JSONBSchemaValidation";

type ColOpts = { nullable?: boolean };
type LookupTable = {
  name: string;
  columns: readonly Pick<
    ColumnInfo,
    "name" | "udt_name" | "is_pkey" | "is_nullable"
  >[];
};

export function getJSONBSchemaTSTypes(
  schema: JSONB.JSONBSchema,
  colOpts: ColOpts,
  outerLeading = "",
  tables: readonly LookupTable[],
): string {
  return getJSONBTSTypes(
    tables,
    { ...(schema as JSONB.FieldTypeObj), nullable: colOpts.nullable },
    undefined,
    outerLeading,
  );
}

const valueToString = (v: any): string => {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return JSON.stringify(v);
  return String(v);
};

const getLookupTSType = (
  tables: readonly LookupTable[],
  fieldType: JSONB.Lookup,
): string => {
  const nullType = fieldType.nullable ? "null | " : "";
  const arrayType = fieldType.type.endsWith("[]") ? "[]" : "";

  if (fieldType.type === "TableLookup" || fieldType.type === "TableLookup[]") {
    return `${nullType}string${arrayType}`;
  }

  if (
    fieldType.type === "ColumnLookup" ||
    fieldType.type === "ColumnLookup[]"
  ) {
    return `${nullType}{ "table": string; "column": string; }${arrayType}`;
  }

  const dataLookup = fieldType as JSONB.RowLookup | JSONB.ValueLookup;
  const cols = tables.find((table) => table.name === dataLookup.table)?.columns;
  if ("column" in dataLookup) {
    const udtName = cols?.find(
      (column) => column.name === dataLookup.column,
    )?.udt_name;
    return `${nullType}${postgresToTsType(udtName ?? "text")}${arrayType}`;
  }

  if (!cols) {
    return `${nullType}any${arrayType}`;
  }
  if (!cols.some((column) => column.is_pkey)) {
    return `${nullType}never${arrayType}`;
  }
  const fields = cols.map(
    ({ name, udt_name, is_pkey, is_nullable }) =>
      `${JSON.stringify(name)}${is_pkey ? "" : "?"}: ${is_nullable ? "null | " : ""}${postgresToTsType(udt_name)};`,
  );
  return `${nullType}{ ${fields.join(" ")} }${arrayType}`;
};

export const getJSONBTSTypes = (
  tables: readonly LookupTable[],
  rawFieldType: JSONB.FieldType,
  options: boolean | { isOneOf?: boolean; strictUnions?: boolean } = {},
  innerLeading = "",
): string => {
  const { isOneOf, strictUnions } =
    typeof options === "boolean" ? { isOneOf: options } : options;
  const nestedType = (field: JSONB.FieldType) =>
    getJSONBTSTypes(tables, field, { isOneOf: true, strictUnions });
  const fieldType = getFieldTypeObj(rawFieldType);
  const nullType = fieldType.nullable ? `null | ` : "";
  if (typeof fieldType.type === "string" && fieldType.type.includes("Lookup")) {
    return getLookupTSType(tables, fieldType as JSONB.Lookup);
  } else if (typeof fieldType.type === "string") {
    /** Primitives */
    const correctType = fieldType.type
      .replace("integer", "number")
      .replace("time", "string")
      .replace("timestamp", "string")
      .replace("FileLike", `{ name: string; type: string; data: Blob; }`)
      .replace("Date", "string");

    if (fieldType.allowedValues) {
      const arrayType = fieldType.type.endsWith("[]") ? "[]" : "";
      return (
        nullType +
        ` (${fieldType.allowedValues.map((v) => JSON.stringify(isObject(v) ? v.value : v)).join(" | ")})${arrayType}`
      );
    }
    return nullType + correctType;

    /** Object */
  } else if (isObject(fieldType.type)) {
    const addSemicolonIfMissing = (v: string) =>
      v.trim().endsWith(";") ? v : v.trim() + ";";
    const { type } = fieldType;
    const spacing = isOneOf ? " " : "  ";
    let objDef =
      ` {${spacing}` +
      getObjectEntries(type)
        .map(([key, value]) => {
          const fieldType = getFieldTypeObj(value);
          const escapedKey = isValidIdentifier(key) ? key : JSON.stringify(key);
          return (
            `${spacing}${escapedKey}${fieldType.optional ? "?" : ""}: ` +
            addSemicolonIfMissing(nestedType(fieldType))
          );
        })
        .join(" ") +
      `${spacing}}`;
    if (!isOneOf) {
      objDef = addSemicolonIfMissing(objDef);
    }

    /** Keep single line */
    if (isOneOf) {
      objDef = objDef.split("\n").join("");
    }
    return nullType + objDef;
  } else if (fieldType.enum) {
    return nullType + fieldType.enum.map((v) => valueToString(v)).join(" | ");
  } else if (fieldType.tuple) {
    const tupleItems = fieldType.tuple.map(nestedType).join(", ");

    return `${nullType}[${tupleItems}]`;
  } else if (fieldType.oneOf || fieldType.oneOfType) {
    const members =
      fieldType.oneOf || fieldType.oneOfType.map((type) => ({ type }));
    const keys = new Set<string>();
    if (strictUnions) {
      for (const member of members) {
        const { type } = getFieldTypeObj(member);
        if (isObject(type)) getKeys(type).forEach((key) => keys.add(key));
      }
    }
    return (
      (fieldType.nullable ? `\n${innerLeading} | null` : "") +
      members
        .map((member) => {
          const memberType = `\n${innerLeading} | ${nestedType(member)}`;
          if (!keys.size) return memberType;
          const { type } = getFieldTypeObj(member);
          if (!isObject(type)) return memberType;
          const excluded = [...keys].filter((key) => !Object.hasOwn(type, key));
          return excluded.length ?
              `${memberType} & { ${excluded.map((key) => `${JSON.stringify(key)}?: never`).join("; ")} }`
            : memberType;
        })
        .join("")
    );
  } else if (fieldType.arrayOf || fieldType.arrayOfType) {
    const arrayOf = fieldType.arrayOf || { type: fieldType.arrayOfType };
    return `${fieldType.nullable ? `null | ` : ""} ( ${nestedType(arrayOf)} )[]`;
  } else if (fieldType.record) {
    const { keysEnum, values, partial } = fieldType.record;
    // TODO: ensure props with undefined values are not allowed in the TS type (strict union)
    const getRecord = (v: string) =>
      partial ? `Partial<Record<${v}>>` : `Record<${v}>`;
    return `${fieldType.nullable ? `null |` : ""} ${getRecord(`${keysEnum?.map((v) => valueToString(v)).join(" | ") ?? "string"}, ${!values ? "any" : nestedType(values)}`)}`;
  } else
    throw (
      "Unexpected getSchemaTSTypes: " + JSON.stringify({ fieldType }, null, 2)
    );
};

const isValidIdentifier = (str: string) => {
  const identifierRegex = /^[A-Za-z$_][A-Za-z0-9$_]*$/;
  return identifierRegex.test(str);
};
