import type { JSONB } from "./JSONBSchemaValidation/JSONBSchema";
import { omitKeys, type StrictUnion } from "./util";
import { isEqual } from "./utilFuncs/isEqual";

type InputFields = JSONB.ObjectType["type"];
type InputUnion = readonly [InputFields, ...InputFields[]];

export type FunctionInputSchema = InputFields | InputUnion;

type InputValue<Fields> =
  Fields extends InputFields ?
    /* A dynamic field map has no concrete schema to resolve. */
    [InputFields, string] extends [Fields, keyof Fields] ?
      Record<string, unknown>
    : JSONB.GetObjectType<Fields>
  : never;

export type JSONBObjectTypeIfDefined<
  T extends FunctionInputSchema | undefined,
> = T extends InputUnion ? StrictUnion<InputValue<T[number]>> : InputValue<T>;

export const isFunctionInputUnion = (
  inputSchema: FunctionInputSchema,
): inputSchema is InputUnion => Array.isArray(inputSchema);

export const getFunctionInputSchema = (
  inputSchema: FunctionInputSchema,
  hiddenFields?: string[],
) => {
  const visibleFields = (fields: InputFields): InputFields =>
    hiddenFields?.length ? omitKeys(fields, hiddenFields) : fields;
  return (
    isFunctionInputUnion(inputSchema) ?
      { oneOfType: inputSchema.map(visibleFields) }
    : { type: visibleFields(inputSchema) }) satisfies
    JSONB.OneOf | JSONB.ObjectType;
};

export const getFunctionInputVariants = (
  inputSchema: FunctionInputSchema,
): readonly InputFields[] =>
  isFunctionInputUnion(inputSchema) ? inputSchema : [inputSchema];

/* A row action can bind a lookup before the caller chooses a variant. */
export const getCommonFunctionInputFields = (
  inputSchema: FunctionInputSchema,
): InputFields => {
  if (!isFunctionInputUnion(inputSchema)) {
    return inputSchema;
  }
  const [first, ...others] = inputSchema;
  return Object.fromEntries(
    Object.entries(first).filter(([key, field]) =>
      others.every((fields) => isEqual(field, fields[key])),
    ),
  );
};
