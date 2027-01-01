import type { AnyObject } from "../filters";
import type { DBSchema, DBTableSchema } from "../index";
import { getKeys } from "../util";

export type PrimitiveTypeMap = {
  number: number;
  integer: number;
  string: string;
  time: string;
  timestamp: string;
  Date: string;
  boolean: boolean;
  any: any;
  unknown: unknown;
  Uint8Array: Uint8Array;
  Blob: Blob;
  FileLike: {
    name: string;
    type: string;
    lastModified?: number;
    data: Uint8Array | Blob;
  };
};

/**
 * Provide more info for allowed values
 */
export type AllowedValueType = null | number | string | boolean;
type AllowedValueInfo = {
  value: AllowedValueType;
  label: string;
  subLabel?: string;
  /**
   * URL of the icon
   */
  icon?: string;
};

export type PrimitiveOptions = {
  allowedValues?:
    | readonly AllowedValueType[]
    | AllowedValueType[]
    | readonly AllowedValueInfo[]
    | AllowedValueInfo[];
  /**
   * Optional MIME types that can be used with Blob or FileLike types.
   * @example
   * { "image/png": 1, "image/jpeg": 1 }
   */
  mimeTypes?: Record<string, 1>;
};

export const PrimitiveTypesObj = {
  boolean: 1,
  number: 1,
  integer: 1,
  string: 1,
  Date: 1,
  time: 1,
  timestamp: 1,
  Uint8Array: 1,
  Blob: 1,
  FileLike: 1,
  any: 1,
  unknown: 1,
} as const satisfies Record<keyof PrimitiveTypeMap, 1>;

export const PrimitiveTypes = getKeys(PrimitiveTypesObj);

/**
 * Instantiations:  49914
 */

export const PrimitiveArrayTypes = PrimitiveTypes.map(
  (v) => `${v}[]` as `${typeof v}[]`,
);
export const DATA_TYPES = [...PrimitiveTypes, ...PrimitiveArrayTypes] as const;
type DataType = (typeof DATA_TYPES)[number];

export namespace JSONB {
  export type BaseOptions = {
    /**
     * If true then field is optional
     */
    optional?: boolean;
    /**
     * If true then value can be null
     */
    nullable?: boolean;
    description?: string;
    title?: string;
    defaultValue?: unknown;
  };

  type LookupBase = BaseOptions & {
    allowedValues?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    enum?: undefined;
    tuple?: undefined;
    record?: undefined;
  };

  type ShowInRowCardOptions = {
    /**
     * Action button text. Defaults to the method name
     */
    actionLabel?: string;
    actionColor?: "danger" | "warn" | "action";
    actionStyle?: AnyObject;
    actionClass?: string;
  };

  type DataLookupOptions = {
    table: string;
    filter?: AnyObject;
    /**
     * Columns used to search
     */
    searchColumns?: string[];
    /**
     * If defined then a button will be shown
     * in the row card footer to access this action
     */
    showInRowCard?: ShowInRowCardOptions;
  };

  type RowLookupOptions = {
    /** Only the primary key is matched. Other properties pass through unchecked. */
    type: "RowLookup" | "RowLookup[]";
    /**
     * Columns used to display the selected row in the dropdown
     */
    displayColumns?: string[];
  };

  type ValueLookupOptions = {
    type: "ValueLookup" | "ValueLookup[]";
    column: string;
  };

  type TableLookupOptions = {
    type: "TableLookup" | "TableLookup[]";
  };

  type ColumnLookupOptions = {
    type: "ColumnLookup" | "ColumnLookup[]";
    filter?: {
      table?: string;
      tsDataType?: string;
      udt_name?: string;
    };
  };

  export type RowLookup = LookupBase & DataLookupOptions & RowLookupOptions;
  export type ValueLookup = LookupBase & DataLookupOptions & ValueLookupOptions;
  export type TableLookup = LookupBase & TableLookupOptions;
  export type ColumnLookup = LookupBase & ColumnLookupOptions;
  export type Lookup = LookupBase &
    (
      | (DataLookupOptions & (RowLookupOptions | ValueLookupOptions))
      | TableLookupOptions
      | ColumnLookupOptions
    );

  export type BasicType = BaseOptions &
    PrimitiveOptions & {
      type: DataType;
      oneOf?: undefined;
      oneOfType?: undefined;
      arrayOf?: undefined;
      arrayOfType?: undefined;
      enum?: undefined;
      tuple?: undefined;
      record?: undefined;
      lookup?: undefined;
    };

  export type ObjectType = BaseOptions & {
    type: ObjectSchema;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    enum?: undefined;
    tuple?: undefined;
    record?: undefined;
    lookup?: undefined;
  };

  export type EnumType = BaseOptions & {
    enum: readonly any[];
    tuple?: undefined;
    type?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    record?: undefined;
    lookup?: undefined;
  };

  export type TupleType = BaseOptions & {
    tuple: readonly FieldType[];
    enum?: undefined;
    type?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    record?: undefined;
    lookup?: undefined;
  };

  export type OneOf = BaseOptions & {
    type?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    enum?: undefined;
    tuple?: undefined;
    record?: undefined;
    lookup?: undefined;
  } & (
      | {
          oneOf?: undefined;
          oneOfType: readonly ObjectSchema[];
        }
      | {
          oneOf: readonly FieldType[];
          oneOfType?: undefined;
        }
    );
  export type ArrayOf = BaseOptions & {
    type?: undefined;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    enum?: undefined;
    tuple?: undefined;
    record?: undefined;
    lookup?: undefined;
  } & (
      | {
          arrayOf?: undefined;
          arrayOfType: ObjectSchema;
        }
      | {
          arrayOf: FieldType;
          arrayOfType?: undefined;
        }
    );

  export type RecordType = BaseOptions & {
    type?: undefined;
    allowedValues?: undefined;
    mimeTypes?: undefined;
    oneOf?: undefined;
    oneOfType?: undefined;
    arrayOf?: undefined;
    arrayOfType?: undefined;
    enum?: undefined;
    tuple?: undefined;
    lookup?: undefined;
    record: {
      keysEnum?: readonly string[];
      values?: FieldType;
      partial?: boolean;
    };
  };

  export type FieldTypeObj =
    | BasicType
    | ObjectType
    | EnumType
    | TupleType
    | OneOf
    | ArrayOf
    | RecordType
    | Lookup;

  export type FieldType = DataType | FieldTypeObj;
  type ObjectSchema = Record<string, FieldType>;

  type AllowedValueFromItem<I> = I extends { value: infer V } ? V : I;

  type AllowedValuesUnion<A extends readonly any[]> = AllowedValueFromItem<
    A[number]
  >;

  type ApplyAllowedToType<Allowed, TType> =
    TType extends readonly any[] ? Allowed[] : Allowed;

  type GetAllowedValues<T, TType> =
    T extends { allowedValues: readonly any[] } ?
      ApplyAllowedToType<AllowedValuesUnion<T["allowedValues"]>, TType>
    : TType;

  type PrimitiveValue<U extends DataType> =
    U extends keyof PrimitiveTypeMap ? PrimitiveTypeMap[U]
    : U extends `${infer P}[]` ?
      P extends keyof PrimitiveTypeMap ?
        PrimitiveTypeMap[P][]
      : never
    : never;

  type GetPrimitiveType<T, U extends DataType> = GetAllowedValues<
    T,
    PrimitiveValue<U>
  >;

  type LookupType = Lookup["type"];
  type ColumnReference = { table: string; column: string };
  type LookupValue<U extends LookupType> =
    U extends "RowLookup" ? AnyObject
    : U extends "RowLookup[]" ? AnyObject[]
    : U extends "ValueLookup" ? any
    : U extends "ValueLookup[]" ? any[]
    : U extends "TableLookup" ? string
    : U extends "TableLookup[]" ? string[]
    : U extends "ColumnLookup" ? ColumnReference
    : U extends "ColumnLookup[]" ? ColumnReference[]
    : never;

  type LookupTables<T, Schema extends DBSchema> = keyof Schema &
    string &
    (T extends { filter: { table: infer Table extends string } } ? Table
    : string);

  type RowLookupValue<Table extends DBTableSchema> =
    Table extends { primaryKey: infer Key extends readonly string[] } ?
      Key extends readonly [] ?
        never
      : Required<Pick<Table["columns"], Key[number]>> &
          Partial<Table["columns"]>
    : Partial<Table["columns"]>;

  type LookupValueWithDBSchema<
    T,
    U extends LookupType,
    Schema extends DBSchema,
  > =
    U extends `${infer ItemType extends LookupType}[]` ?
      LookupValueWithDBSchema<T, ItemType, Schema>[]
    : U extends "TableLookup" ? keyof Schema & string
    : U extends "ColumnLookup" ?
      {
        [Table in LookupTables<T, Schema>]: {
          table: Table;
          column: keyof Schema[Table]["columns"] & string;
        };
      }[LookupTables<T, Schema>]
    : T extends { table: infer Table extends string } ?
      string extends Table ? LookupValue<U>
      : Table extends keyof Schema ?
        U extends "RowLookup" ? RowLookupValue<Schema[Table]>
        : T extends { column: infer Column extends string } ?
          string extends Column ? LookupValue<U>
          : Column extends keyof Schema[Table]["columns"] ?
            Schema[Table]["columns"][Column]
          : never
        : never
      : never
    : never;

  type ResolveRecord<
    R extends RecordType["record"],
    Schema extends DBSchema | void,
  > = Record<
    R extends { keysEnum: readonly string[] } ? R["keysEnum"][number] : string,
    R extends { values: infer V } ?
      V extends FieldType ?
        GetType<V, Schema>
      : any
    : any
  >;
  /* Stop at an unconstrained list of fields instead of expanding FieldType recursively. */
  type ResolveTuple<
    T extends readonly FieldType[],
    Schema extends DBSchema | void,
  > =
    FieldType[] extends T ? unknown[]
    : { -readonly [K in keyof T]: GetType<T[K], Schema> };
  type ResolveField<T, Schema extends DBSchema | void> =
    T extends { type: infer U } ?
      U extends DataType ? GetPrimitiveType<T, U>
      : U extends LookupType ?
        Schema extends DBSchema ?
          LookupValueWithDBSchema<T, U, Schema>
        : LookupValue<U>
      : U extends ObjectSchema ? GetObjectType<U, Schema>
      : never
    : T extends { enum: readonly any[] } ? T["enum"][number]
    : T extends { tuple: infer U } ?
      U extends readonly FieldType[] ?
        ResolveTuple<U, Schema>
      : never
    : T extends { arrayOfType: infer U } ?
      U extends ObjectSchema ?
        GetObjectType<U, Schema>[]
      : never
    : T extends { arrayOf: infer U } ?
      U extends FieldType ?
        GetType<U, Schema>[]
      : never
    : T extends { oneOf: infer U } ?
      /* Lists without "unknown" cannot be the full FieldType[], so skip the recursion guard. */
      U extends readonly (infer Item extends Exclude<FieldType, "unknown">)[] ?
        GetType<Item, Schema>
      : U extends readonly FieldType[] ?
        FieldType[] extends U ?
          unknown
        : GetType<U[number], Schema>
      : never
    : T extends { oneOfType: readonly (infer U)[] } ?
      U extends ObjectSchema ?
        GetObjectType<U, Schema>
      : never
    : T extends { record: infer R } ?
      R extends RecordType["record"] ?
        ResolveRecord<R, Schema>
      : never
    : any;

  export type GetType<
    T extends FieldType | Omit<FieldTypeObj, "optional">,
    Schema extends DBSchema | void = void,
  > =
    T extends DataType ? PrimitiveValue<T>
    : T extends { nullable: true } ? null | ResolveField<T, Schema>
    : ResolveField<T, Schema>;

  type OptionalKeys<S extends ObjectSchema> = {
    [K in keyof S]-?: S[K] extends { optional: true } ? K : never;
  }[keyof S];

  type RequiredKeys<S extends ObjectSchema> = Exclude<keyof S, OptionalKeys<S>>;

  export type GetObjectType<
    S extends ObjectSchema,
    Schema extends DBSchema | void = void,
  > = {
    [K in RequiredKeys<S>]: GetType<S[K], Schema>;
  } & {
    [K in OptionalKeys<S>]?: GetType<S[K], Schema>;
  };

  type RootLookupOptions = {
    table?: string;
    filter?: AnyObject;
    searchColumns?: string[];
    showInRowCard?: ShowInRowCardOptions;
    column?: string;
    displayColumns?: string[];
  };

  export type JSONBSchema = Omit<FieldTypeObj, "optional"> & RootLookupOptions;

  export type GetSchemaType<S extends JSONBSchema> = GetType<S>;

  export type GetTypeIfDefined<Schema extends FieldType | undefined> =
    Schema extends FieldType ? GetType<Schema> : never;

  /** Older schemas without key metadata can only infer partial rows. */
  export type GetSchemaTypeWithDBSchema<
    S extends JSONBSchema,
    Schema extends DBSchema | void,
  > = GetType<S, Schema>;

  export type GetTypeIfDefinedWithDBSchema<
    Field extends FieldType | undefined,
    Schema extends DBSchema | void,
  > = Field extends FieldType ? GetType<Field, Schema> : never;
}
