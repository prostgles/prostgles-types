import type { AnyObject } from "../filters";
import { isDate, isMap, isSet } from "./isEqual";

/* Primitive errors are text, but numeric and boolean details retain their types. */
export const getSerialisableError = (
  rawError: unknown,
  includeStack = false,
): AnyObject | any[] | string | undefined | null => {
  const ancestors = new WeakSet<object>();
  const serialize = (value: unknown, asError: boolean): unknown => {
    if (value === null || typeof value === "string") {
      return value;
    }
    if (typeof value === "number" || typeof value === "boolean") {
      if (asError) {
        return value.toString();
      }
      return typeof value === "number" && !Number.isFinite(value) ?
          null
        : value;
    }
    if (typeof value === "bigint") {
      return value.toString();
    }
    if (typeof value !== "object") {
      return undefined;
    }
    if (ancestors.has(value)) {
      return "[Circular]";
    }
    ancestors.add(value);
    const result = serializeObject(value, asError);
    ancestors.delete(value);
    return result;
  };

  const serializeObject = (value: object, asError: boolean) => {
    if (isDate(value)) {
      return Date.prototype.toJSON.call(value);
    }
    if (isMap(value) || isSet(value)) {
      const items: unknown[] = [];
      for (const item of value) {
        items.push(serialize(item, false) ?? null);
      }
      return items;
    }
    if (Array.isArray(value)) {
      const items: unknown[] = [];
      for (let index = 0; index < value.length; index++) {
        const item = Object.getOwnPropertyDescriptor(value, index);
        items.push(
          item?.enumerable ? (serialize(item.value, asError) ?? null) : null,
        );
      }
      return items;
    }
    const fields = getErrorFields(value, includeStack);
    for (const key of Object.keys(fields)) {
      const field = serialize(fields[key], false);
      if (field === undefined) {
        delete fields[key];
      } else {
        fields[key] = field;
      }
    }
    return { ...fields };
  };

  const error = serialize(rawError, true);
  if (typeof error === "object" || typeof error === "string") {
    return error;
  }
  return undefined;
};

const getErrorFields = (value: AnyObject, includeStack: boolean) => {
  /* Copy only enumerable data properties, including a literal "__proto__" key. */
  const fields: Record<string, unknown> = { __proto__: null };
  for (const key of Object.keys(value)) {
    if (!includeStack && key === "stack") {
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor && "value" in descriptor) {
      fields[key] = descriptor.value;
    }
  }

  const readField = (key: keyof AggregateError | keyof DOMException) => {
    try {
      fields[key] = value[key];
    } catch {
      /* A throwing error accessor must not mask the original failure. */
      fields[key] = "[Unreadable]";
    }
  };
  const isDOMException =
    typeof DOMException !== "undefined" && value instanceof DOMException;
  const isError =
    value instanceof Error ||
    (!(Symbol.toStringTag in value) &&
      Object.prototype.toString.call(value) === "[object Error]");
  if (!isError && !isDOMException) {
    return fields;
  }

  readField("name");
  readField("message");
  if (includeStack) {
    readField("stack");
  }
  if (isDOMException) {
    readField("code");
  } else {
    readField("cause");
    if (
      typeof AggregateError !== "undefined" &&
      (value instanceof AggregateError || fields.name === AggregateError.name)
    ) {
      readField("errors");
    }
  }
  return fields;
};
