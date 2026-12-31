import {
  getPrimaryKeyColumns,
  getPrimaryKeyValues,
} from "../getPrimaryKeyColumns";
import type { ColumnInfo, ValidatedColumnInfo } from "../index";
import {
  getFunctionInputVariants,
  type FunctionInputSchema,
} from "../functionInput";
import { getKeys, isDefined, isEmpty, isObject } from "../util";
import { includes } from "../utilFuncs/includes";
import type { JSONB, PrimitiveTypeMap } from "./JSONBSchema";
import { safeGetKeys, safeGetProperty, safeHasOwn } from "./utils";

type ValidationOptions = {
  allowExtraProperties?: boolean;
};

type PendingLookupValidation = {
  schema: JSONB.Lookup;
  value: unknown;
  path: string[];
};

type KeyColumn = Pick<ColumnInfo, "name" | "is_pkey" | "udt_name">;
type LookupColumn = KeyColumn & Pick<ValidatedColumnInfo, "tsDataType">;
export type LookupTableHandler = {
  findOne?: (filter: Record<string, unknown>) => Promise<unknown>;
  getColumns?: () => Promise<LookupColumn[]>;
};
type DBHandler = ReadonlyMap<string, LookupTableHandler>;

type LookupPrimitive = null | number | string | boolean | undefined;
export const isLookupPrimitive = (value: unknown): value is LookupPrimitive =>
  value == null || ["number", "string", "boolean"].includes(typeof value);

export const getFieldTypeObj = (
  rawFieldType: JSONB.FieldType,
): JSONB.FieldTypeObj => {
  if (typeof rawFieldType === "string") return { type: rawFieldType };

  return rawFieldType;
};

const isUint8ArrayOrBuffer = (val: unknown): val is Uint8Array => {
  return (
    val instanceof Blob ||
    //@ts-ignore
    (typeof Buffer !== "undefined" && val instanceof Buffer) ||
    //@ts-ignore
    (typeof ArrayBuffer !== "undefined" && val instanceof ArrayBuffer)
  );
};

type DataType = JSONB.BasicType["type"];
type ElementType<T extends DataType> = T extends `${infer E}[]` ? E : never;
type ArrayTypes = Extract<DataType, `${string}[]`>;
type NonArrayTypes = Extract<Exclude<DataType, ArrayTypes>, string>;
const PRIMITIVE_VALIDATORS: {
  [K in NonArrayTypes]: (
    val: any,
    /**
     * TODO: tidy schema types
     */
    schema: JSONB.BasicType | JSONB.ObjectType | JSONB.Lookup,
  ) => boolean;
  // removed for performance
  // ) => val is K extends keyof PrimitiveTypeMap ? PrimitiveTypeMap[K] : unknown;
} = {
  string: (val) => typeof val === "string",
  number: (val): val is number =>
    typeof val === "number" && Number.isFinite(val),
  integer: (val): val is number =>
    typeof val === "number" && Number.isInteger(val),
  boolean: (val): val is boolean => typeof val === "boolean",
  time: (val) => typeof val === "string",
  timestamp: (val) => typeof val === "string",
  any: (val): val is any =>
    typeof val !== "function" && typeof val !== "symbol",
  unknown: (val): val is unknown =>
    typeof val !== "function" && typeof val !== "symbol",
  Date: (val) => typeof val === "string",
  Uint8Array: isUint8ArrayOrBuffer,
  Blob: isUint8ArrayOrBuffer,
  FileLike: (val, s): val is PrimitiveTypeMap["FileLike"] => {
    if (s.type !== "FileLike") {
      throw new Error("FileLike type must have type 'FileLike'");
    }
    const validStructure =
      isObject(val) &&
      typeof val.name === "string" &&
      typeof val.type === "string" &&
      isUint8ArrayOrBuffer(val.data);
    if (validStructure && s.mimeTypes) {
      const validMime = Object.keys(s.mimeTypes).some(
        (mime) => val.type === mime,
      );
      if (!validMime) {
        throw new Error(
          `Invalid FileLike type. Expected one of: ${Object.keys(s.mimeTypes).join(", ")}`,
        );
      }
    }

    return validStructure;
  },
};
const PRIMITIVE_VALIDATORS_KEYS = getKeys(PRIMITIVE_VALIDATORS);
const getElementType = <T extends DataType>(
  type: T,
): undefined | ElementType<T> => {
  if (typeof type === "string" && type.endsWith("[]")) {
    const elementType = type.slice(0, -2);
    if (!includes(PRIMITIVE_VALIDATORS_KEYS, elementType)) {
      throw new Error(`Invalid array field type ${type}`);
    }
    return elementType as ElementType<T>;
  }
};

const getValidator = (
  type: Extract<DataType, string>,
  fieldType: JSONB.BasicType | JSONB.ObjectType | JSONB.Lookup,
) => {
  const elem = getElementType(type);
  if (elem) {
    const validator = PRIMITIVE_VALIDATORS[elem];
    return {
      isArray: true,
      validator: (v: any) =>
        Array.isArray(v) && v.every((v) => validator(v, fieldType)),
    };
  }
  const validator = PRIMITIVE_VALIDATORS[type as NonArrayTypes];
  if (!(validator as any)) {
    throw new Error(`Unknown field type ${type}`);
  }
  return { isArray: false, validator };
};

const getPropertyValidationError = (
  value: any,
  rawFieldType: JSONB.FieldType,
  path: string[] = [],
  opts: ValidationOptions | undefined,
  pendingLookupValidations?: PendingLookupValidation[],
): string | undefined => {
  const err = `${path.join(".")} is of invalid type. Expecting ${getTypeDescription(rawFieldType).replaceAll("\n", "")}`;
  const fieldDefinition = getFieldTypeObj(rawFieldType);

  const { type, allowedValues, nullable, optional } = fieldDefinition;
  if (nullable && value === null) return;
  if (optional && value === undefined) return;
  if (allowedValues) {
    if (typeof type !== "string") {
      throw new Error("allowedValues is only supported for primitive types");
    }

    const isArrayType = type.endsWith("[]");
    const valuesToTest = isArrayType && Array.isArray(value) ? value : [value];
    const normalisedAllowedValues = allowedValues.map((v) =>
      isObject(v) ? v.value : v,
    );
    for (const [index, val] of valuesToTest.entries()) {
      if (!normalisedAllowedValues.includes(val)) {
        const pathInfo =
          isArrayType ? `${path.join(".")}[${index}]` : path.join(".");
        return `${pathInfo} is of invalid type. Expecting ${normalisedAllowedValues
          .map((v) => (typeof v === "string" ? JSON.stringify(v) : String(v)))
          .join(" | ")} But got ${JSON.stringify(val)}`;
      }
    }
  }
  if (type) {
    if (isObject(type)) {
      if (!isObject(value)) {
        return err;
      }
      for (const subKey of safeGetKeys(type)) {
        const subSchema = safeGetProperty(type, subKey);
        const propIsOptional = isObject(subSchema) && subSchema.optional;
        if (!propIsOptional && !safeHasOwn(value, subKey)) {
          return `${[...path, subKey].join(".")} is missing but required`;
        }
        const error = getPropertyValidationError(
          safeGetProperty(value, subKey),
          subSchema,
          [...path, subKey],
          opts,
          pendingLookupValidations,
        );
        if (error !== undefined) {
          return error;
        }
      }

      if (!opts?.allowExtraProperties) {
        /** Check for extra properties */
        const valueKeys = safeGetKeys(value);
        const schemaKeys = safeGetKeys(type);
        const extraKeys = valueKeys.filter((key) => !schemaKeys.includes(key));
        if (extraKeys.length) {
          return `${path.join(".")} has extra properties: ${extraKeys.join(", ")}`;
        }
      }

      return;
    }

    if (type.includes("Lookup")) {
      if (!pendingLookupValidations) {
        throw new Error("Lookup types are not supported for validation");
      }
      const isArray = type.endsWith("[]");
      if (isArray !== Array.isArray(value)) return err;

      const lookupType = type.replace("[]", "");
      const values = isArray ? value : [value];
      const isValid = values.every((item: unknown) => {
        if (lookupType === "RowLookup") {
          return isObject(item);
        }
        if (lookupType === "ValueLookup") return isLookupPrimitive(item);
        if (lookupType === "TableLookup") return typeof item === "string";
        return (
          isObject(item) &&
          typeof safeGetProperty(item, "table") === "string" &&
          typeof safeGetProperty(item, "column") === "string" &&
          safeGetKeys(item).every((key) => key === "table" || key === "column")
        );
      });
      if (!isValid) return err;

      pendingLookupValidations.push({
        schema: fieldDefinition as JSONB.Lookup,
        value,
        path,
      });
      return;
    }
    const { validator } = getValidator(type as DataType, fieldDefinition);
    const isValid = validator(value, fieldDefinition);
    if (!isValid) {
      return err;
    }
    return;
  }

  if (fieldDefinition.tuple) {
    const tuple = fieldDefinition.tuple;

    if (!Array.isArray(value)) {
      return (
        err + `[${tuple.map((item) => getTypeDescription(item)).join(", ")}]`
      );
    }

    if (value.length !== tuple.length) {
      const tuplePath = path.length ? path.join(".") : "value";
      return `${tuplePath} is of invalid tuple length. Expecting ${tuple.length} elements but got ${value.length}`;
    }

    for (const [index, elementSchema] of tuple.entries()) {
      const elementError = getPropertyValidationError(
        value[index],
        elementSchema,
        [...path, `${index}`],
        opts,
        pendingLookupValidations,
      );

      if (elementError !== undefined) {
        return elementError;
      }
    }

    return;
  }

  if (fieldDefinition.enum) {
    const otherOptions: any[] = [];
    if (fieldDefinition.nullable) otherOptions.push(null);
    if (fieldDefinition.optional) otherOptions.push(undefined);
    // err += `one of: ${JSON.stringify([...fieldType.enum, ...otherOptions]).slice(1, -1)}`;

    if (!fieldDefinition.enum.includes(value)) return err;
    return;
  }

  const arrayOf =
    fieldDefinition.arrayOf ??
    (fieldDefinition.arrayOfType ?
      { type: fieldDefinition.arrayOfType }
    : undefined);
  if (arrayOf) {
    if (!Array.isArray(value)) {
      return err + " an array";
    }
    const error = value
      .map((element, i) => {
        return getPropertyValidationError(
          element,
          arrayOf,
          [...path, `${i}`],
          opts,
          pendingLookupValidations,
        );
      })
      .filter(isDefined)[0];
    if (error !== undefined) {
      return `${err}. Error at index ${path.length > 0 ? path.join(".") + "." : ""}\n\n${error}`;
    }
    return;
  }

  const oneOf =
    fieldDefinition.oneOf ??
    fieldDefinition.oneOfType?.map((type) => ({ type }));
  if (oneOf) {
    if (!oneOf.length) {
      return err + "to not be empty";
    }
    let firstError: string | undefined;
    const validMember = oneOf.find((member) => {
      const pendingLookupCount = pendingLookupValidations?.length ?? 0;
      const error = getPropertyValidationError(
        value,
        member,
        path,
        opts,
        pendingLookupValidations,
      );
      if (error !== undefined && pendingLookupValidations) {
        pendingLookupValidations.length = pendingLookupCount;
      }
      firstError ??= error;
      return error === undefined;
    });
    if (validMember) {
      return;
    }
    return err;
  }
  if (fieldDefinition.record) {
    const { keysEnum, partial, values: valuesSchema } = fieldDefinition.record;
    if (!isObject(value)) {
      return err + "object";
    }
    if (partial && isEmpty(value)) {
      return;
    }
    const valueKeys = getKeys(value);
    const missingKey =
      partial ? undefined : keysEnum?.find((key) => !valueKeys.includes(key));
    if (missingKey !== undefined) {
      return `${err} to have key ${missingKey}`;
    }
    const extraKeys =
      keysEnum && valueKeys.filter((key) => !keysEnum.includes(key));
    if (extraKeys?.length) {
      return `${err} has extra keys: ${extraKeys}`;
    }
    if (valuesSchema) {
      for (const propKey of safeGetKeys(value)) {
        const propValue = safeGetProperty(value, propKey);
        const valError = getPropertyValidationError(
          propValue,
          valuesSchema,
          [...path, propKey],
          opts,
          pendingLookupValidations,
        );
        if (valError !== undefined) {
          return `${valError}`;
        }
      }
    }
    return;
  }
  return `Could not validate field type. Some logic might be missing: ${JSON.stringify(fieldDefinition)}`;
};

const getTypeDescription = (schema: JSONB.FieldType): string => {
  const schemaObj = getFieldTypeObj(schema);
  const { type, nullable, optional, record } = schemaObj;
  const oneOf =
    schemaObj.oneOf ?? schemaObj.oneOfType?.map((type) => ({ type }));
  const allowedTypes: any[] = [];
  if (nullable) allowedTypes.push("null");
  if (optional) allowedTypes.push("undefined");
  if (typeof type === "string") {
    allowedTypes.push(type);
  } else if (type) {
    if (isObject(type)) {
      const keyOpts: string[] = [];
      Object.entries(type).forEach(([key, value]) => {
        keyOpts.push(`${key}: ${getTypeDescription(value)}`);
      });
      allowedTypes.push(`{ ${keyOpts.join("; ")} }`);
    }
  }
  schemaObj.enum?.forEach((v) => {
    if (v === null) {
      allowedTypes.push("null");
    } else if (v === undefined) {
      allowedTypes.push("undefined");
    } else if (typeof v === "string") {
      allowedTypes.push(JSON.stringify(v));
    } else {
      allowedTypes.push(v);
    }
  });
  oneOf?.forEach((v) => {
    const type = getTypeDescription(v);
    allowedTypes.push(type);
  });
  if (record) {
    const { keysEnum, partial, values } = record;
    const optional = partial ? "?" : "";
    const valueType = !values ? "any" : getTypeDescription(values);
    if (keysEnum) {
      allowedTypes.push(
        `{ [${keysEnum.join(" | ")}]${optional}: ${valueType} }`,
      );
    } else {
      allowedTypes.push(`{ [key: string]${optional}: ${valueType} }`);
    }
  }

  return allowedTypes.join(" | ");
};

export const getJSONBObjectSchemaValidationError = <
  S extends JSONB.ObjectType["type"],
>(
  schema: S,
  obj: any,
  objName = "input",
  optional = false,
  opts?: ValidationOptions,
):
  | { error: string; data?: undefined }
  | { error?: undefined; data: JSONB.GetObjectType<S> } => {
  if (obj === undefined && !optional)
    return { error: `Expecting ${objName} to be defined` };
  if (!isObject(obj)) {
    return { error: `Expecting ${objName} to be an object` };
  }
  const error = getPropertyValidationError(obj, { type: schema }, [], opts);
  if (error) {
    return { error };
  }
  return { data: obj as JSONB.GetObjectType<S> };
};

export const getJSONBSchemaValidationError = <S extends JSONB.FieldType>(
  schema: S,
  obj: any,
  opts?: ValidationOptions,
):
  | { error: string; data?: undefined }
  | { error?: undefined; data: JSONB.GetType<S> } => {
  const error = getPropertyValidationError(obj, schema, undefined, opts);
  if (error) {
    return { error };
  }
  return { data: obj as JSONB.GetType<S> };
};

const getLookupValuePath = (path: string[], index?: number): string => {
  const result = [
    ...path,
    ...(index === undefined ? [] : [String(index)]),
  ].join(".");
  return result || "value";
};

const getLookupValidationError = async (
  lookup: PendingLookupValidation,
  db: DBHandler,
): Promise<string | undefined> => {
  const { schema, path } = lookup;
  const isArray = schema.type.endsWith("[]");
  const values = isArray ? (lookup.value as unknown[]) : [lookup.value];
  let getRowFilter: ReturnType<typeof createPrimaryKeyFilter> | undefined;

  for (const [index, value] of values.entries()) {
    const valuePath = getLookupValuePath(path, isArray ? index : undefined);

    if (schema.type === "TableLookup" || schema.type === "TableLookup[]") {
      if (!db.has(value as string)) {
        return `${valuePath} references an unknown table ${JSON.stringify(value)}`;
      }
      continue;
    }

    if (schema.type === "ColumnLookup" || schema.type === "ColumnLookup[]") {
      const reference = value as { table: string; column: string };
      if (schema.filter?.table && reference.table !== schema.filter.table) {
        return `${valuePath} references a column that does not match the lookup filter`;
      }

      const tableHandler = db.get(reference.table);
      if (!tableHandler) {
        return `${valuePath} references an unknown table ${JSON.stringify(reference.table)}`;
      }
      if (!tableHandler.getColumns) {
        return `${valuePath} cannot read columns of ${JSON.stringify(reference.table)}`;
      }
      const columns = await tableHandler.getColumns();
      const column = columns.find(({ name }) => name === reference.column);
      if (
        !column ||
        (schema.filter?.tsDataType &&
          column.tsDataType !== schema.filter.tsDataType) ||
        (schema.filter?.udt_name && column.udt_name !== schema.filter.udt_name)
      ) {
        return `${valuePath} references an unknown or disallowed column ${JSON.stringify(`${reference.table}.${reference.column}`)}`;
      }
      continue;
    }

    const dataLookup = schema as JSONB.RowLookup | JSONB.ValueLookup;
    const tableHandler = db.get(dataLookup.table);

    if (!tableHandler?.findOne) {
      return `${valuePath} cannot read rows of ${JSON.stringify(dataLookup.table)}`;
    }

    let valueFilter: Record<string, unknown>;
    if ("column" in dataLookup) {
      if (!isLookupPrimitive(value)) {
        return `${valuePath} contains a non-primitive lookup value`;
      }
      valueFilter = { [dataLookup.column]: value };
    } else {
      if (!tableHandler.getColumns) {
        return `${valuePath} cannot read columns of ${JSON.stringify(dataLookup.table)}`;
      }
      getRowFilter ??= createPrimaryKeyFilter(await tableHandler.getColumns());
      const filter = getRowFilter(value);
      if (!filter) {
        return `${valuePath} requires the complete primary key of ${JSON.stringify(dataLookup.table)}`;
      }
      valueFilter = filter;
    }
    const filter =
      dataLookup.filter ?
        { $and: [dataLookup.filter, valueFilter] }
      : valueFilter;
    const row = await tableHandler.findOne(filter);
    if (!row) {
      return `${valuePath} does not reference an existing row in ${JSON.stringify(dataLookup.table)}`;
    }
  }
};

/** Match key values literally, including JSON strings, JSON null and operator-shaped objects. */
export const getPrimaryKeyFilter = (
  row: unknown,
  columns: readonly KeyColumn[],
) => createPrimaryKeyFilter(columns)(row);

const createPrimaryKeyFilter = (columns: readonly KeyColumn[]) => {
  const primaryKey = getPrimaryKeyColumns(columns);
  const names = primaryKey.map(({ name }) => name);
  return (row: unknown) => {
    const key = getPrimaryKeyValues(row, names);
    if (!key) {
      return;
    }
    for (const { name, udt_name } of primaryKey) {
      const value = key[name];
      if (udt_name === "jsonb") {
        key[name] = JSON.stringify(value);
      } else if (!isValidKeyValue(value, udt_name)) {
        return;
      }
    }
    return Object.fromEntries(names.map((name) => [name, { $eq: key[name] }]));
  };
};

/* PostgreSQL casts scalar values and supports nulls and multiple dimensions in arrays. */
const isValidKeyValue = (value: unknown, udtName: KeyColumn["udt_name"]) => {
  if (udtName.startsWith("_")) {
    return (
      Array.isArray(value) &&
      (udtName === "_jsonb" || value.flat(Infinity).every(isLookupPrimitive))
    );
  }
  if (udtName === "bytea" && value instanceof Uint8Array) {
    return true;
  }
  return value !== null && isLookupPrimitive(value);
};

/** Validates the schema and checks lookup values against the supplied database handlers. */
export const getJSONBSchemaValidationErrorAsync = async <
  S extends JSONB.FieldType,
>(
  schema: S,
  obj: any,
  dbHandlerMap: DBHandler,
  opts?: ValidationOptions,
): Promise<
  | { error: string; data?: undefined }
  | { error?: undefined; data: JSONB.GetType<S> }
> => {
  const error = await getValidationErrorWithLookups(
    schema,
    obj,
    dbHandlerMap,
    opts,
  );
  if (error) return { error };
  return { data: obj as JSONB.GetType<S> };
};

/** Return the fields of the first variant whose structure and lookups both match. */
export const getValidatedFunctionInputFields = async (
  inputSchema: FunctionInputSchema,
  value: unknown,
  db: DBHandler,
  resolveFields: (
    fields: JSONB.ObjectType["type"],
  ) => JSONB.ObjectType["type"] = (fields) => fields,
) => {
  const errors: string[] = [];
  let firstVariantFailure: unknown;
  for (const fields of getFunctionInputVariants(inputSchema)) {
    try {
      const error = await getValidationErrorWithLookups(
        { type: resolveFields(fields) },
        value,
        db,
      );
      if (!error) return fields;
      errors.push(error.startsWith(" ") ? "input" + error : error);
    } catch (cause) {
      firstVariantFailure ??= cause;
    }
  }
  throw (
    firstVariantFailure ??
    (errors.join(" or ") || "Function input has no variants")
  );
};

const getValidationErrorWithLookups = (
  schema: JSONB.FieldType,
  value: unknown,
  db: DBHandler,
  opts?: ValidationOptions,
) => {
  const pendingLookupValidations: PendingLookupValidation[] = [];
  const error = getPropertyValidationError(
    value,
    schema,
    undefined,
    opts,
    pendingLookupValidations,
  );
  return error ?? validateLookups(pendingLookupValidations, db);
};

const validateLookups = async (
  lookups: PendingLookupValidation[],
  db: DBHandler,
) => {
  for (const lookup of lookups) {
    const error = await getLookupValidationError(lookup, db);
    if (error) return error;
  }
};

export const validateJSONBObjectAgainstSchema = <
  S extends JSONB.ObjectType["type"],
>(
  schema: S,
  obj: any,
  objName: string,
  optional = false,
): obj is JSONB.GetObjectType<S> => {
  const { error } = getJSONBObjectSchemaValidationError(
    schema,
    obj,
    objName,
    optional,
  );
  return error === undefined;
};
export const assertJSONBObjectAgainstSchema = <
  S extends JSONB.ObjectType["type"],
>(
  schema: S,
  obj: any,
  objName: string,
  optional = false,
): asserts obj is JSONB.GetObjectType<S> => {
  const { error } = getJSONBObjectSchemaValidationError(
    schema,
    obj,
    objName,
    optional,
  );
  if (error) {
    throw new Error(error);
  }
};
