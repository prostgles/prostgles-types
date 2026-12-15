/** Compares values deeply, matching circular references to corresponding ancestors by default. */
export const isEqual = (
  left: unknown,
  right: unknown,
  circularMode?: CircularMode,
): boolean => {
  if (left === right) return true;
  const activePairs = new WeakMap<object, WeakSet<object>>();
  const rightAncestors = circularMode ? undefined : new WeakSet<object>();
  let equalSharedObjects: WeakSet<object> | undefined;

  const compare = (x: unknown, y: unknown): boolean => {
    if (
      x === null ||
      y === null ||
      typeof x !== "object" ||
      typeof y !== "object"
    ) {
      return x === y || (x !== x && y !== y);
    }

    /* A different object pair changes which ancestors a shared reference can match. */
    if (x !== y) equalSharedObjects = undefined;
    const previousMatches = activePairs.get(x);
    if (rightAncestors && (previousMatches || rightAncestors.has(y))) {
      return previousMatches?.has(y) ?? false;
    }
    if (x === y) {
      if (circularMode || equalSharedObjects?.has(x)) return true;
      equalSharedObjects ??= new WeakSet<object>();
    }
    if (previousMatches?.has(y)) {
      if (circularMode !== "quiet") {
        console.trace("Circular reference detected in isEqual", x, y);
      }
      if (circularMode === "error") {
        throw new Error("Circular reference detected in isEqual");
      }
      return circularMode === "return-true";
    }

    const matches = previousMatches ?? new WeakSet<object>();
    if (!previousMatches) activePairs.set(x, matches);
    matches.add(y);
    rightAncestors?.add(y);
    const sharedObjects = equalSharedObjects;
    const equal = compareObjectValues(x, y, compare);
    if (equal && sharedObjects) sharedObjects.add(x);
    else equalSharedObjects = undefined;
    if (previousMatches) matches.delete(y);
    else activePairs.delete(x);
    rightAncestors?.delete(y);
    return equal;
  };
  return compare(left, right);
};

type CircularMode = "quiet" | "trace" | "error" | "return-true";

const compareObjectValues = (
  x: object,
  y: object,
  compare: (left: unknown, right: unknown) => boolean,
): boolean => {
  if (isDate(x) || isDate(y)) {
    return x === y || (isDate(x) && isDate(y) && x.getTime() === y.getTime());
  }

  if (isRegExp(x) || isRegExp(y)) {
    return (
      isRegExp(x) && isRegExp(y) && x.source === y.source && x.flags === y.flags
    );
  }

  const xIsArray = Array.isArray(x);
  const yIsArray = Array.isArray(y);
  if (xIsArray && yIsArray) {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      const value: unknown = x[i];
      if (!compare(value, x === y ? value : y[i])) return false;
    }
    return true;
  }

  if (xIsArray !== yIsArray) {
    return false;
  }

  if (ArrayBuffer.isView(x) || ArrayBuffer.isView(y)) {
    if (!ArrayBuffer.isView(x) || !ArrayBuffer.isView(y)) return false;
    if (x === y) return true;
    return equalBytes(
      new Uint8Array(x.buffer, x.byteOffset, x.byteLength),
      new Uint8Array(y.buffer, y.byteOffset, y.byteLength),
    );
  }

  if (isArrayBuffer(x) || isArrayBuffer(y)) {
    if (!isArrayBuffer(x) || !isArrayBuffer(y)) return false;
    return x === y || equalBytes(new Uint8Array(x), new Uint8Array(y));
  }

  if (isSet(x)) {
    if (!isSet(y) || x.size !== y.size) return false;
    if (!haveMatchingEntries(x.keys(), y.keys(), compare)) return false;
  } else if (isMap(x)) {
    if (!isMap(y) || x.size !== y.size) return false;
    const entriesMatch = (key: unknown, otherKey: unknown) =>
      compare(key, otherKey) && compare(x.get(key), y.get(otherKey));
    if (!haveMatchingEntries(x.keys(), y.keys(), entriesMatch)) return false;
  } else if (isMap(y) || isSet(y)) {
    return false;
  }

  const xKeys = Object.keys(x);
  if (xKeys.length !== Object.keys(y).length) return false;
  for (const key of xKeys) {
    if (!Object.getOwnPropertyDescriptor(y, key)?.enumerable) return false;
    const value: unknown = Reflect.get(x, key);
    if (!compare(value, x === y ? value : Reflect.get(y, key))) return false;
  }

  return true;
};

const equalBytes = (left: ArrayLike<number>, right: ArrayLike<number>) => {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
};

export const isSet = (value: object): value is Set<unknown> =>
  value instanceof Set || hasForeignBrand(value, Set.prototype, "size");
export const isMap = (value: object): value is Map<unknown, unknown> =>
  value instanceof Map || hasForeignBrand(value, Map.prototype, "size");
export const isDate = (value: object): value is Date =>
  value instanceof Date || hasForeignBrand(value, Date.prototype, "getTime");
const isRegExp = (value: object): value is RegExp =>
  value instanceof RegExp || hasForeignBrand(value, RegExp.prototype, "source");
const isArrayBuffer = (value: object): value is ArrayBuffer =>
  value instanceof ArrayBuffer ||
  hasForeignBrand(value, ArrayBuffer.prototype, "byteLength");

/* Native getters and methods recognize their receivers across realms. */
const hasForeignBrand = <T extends object>(
  value: object,
  prototype: T,
  member: keyof T,
) => {
  if (value instanceof Object || !(member in value)) return false;
  try {
    const nativeMember: unknown = Reflect.get(prototype, member, value);
    if (typeof nativeMember === "function") nativeMember.call(value);
    return true;
  } catch {
    return false;
  }
};

const haveMatchingEntries = (
  leftKeys: IterableIterator<unknown>,
  rightKeys: IterableIterator<unknown>,
  entriesMatch: (key: unknown, otherKey: unknown) => boolean,
): boolean => {
  const unmatchedKeys = new Set<unknown>(rightKeys);
  const deleteMatchingEntry = (key: unknown) => {
    if (unmatchedKeys.has(key) && entriesMatch(key, key)) {
      return unmatchedKeys.delete(key);
    }
    if (key !== null && typeof key === "object") {
      for (const otherKey of unmatchedKeys) {
        if (otherKey !== key && entriesMatch(key, otherKey)) {
          return unmatchedKeys.delete(otherKey);
        }
      }
    }
    return false;
  };
  for (const key of leftKeys) {
    if (!deleteMatchingEntry(key)) return false;
  }
  return true;
};
