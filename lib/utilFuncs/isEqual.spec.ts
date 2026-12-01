import { strict as assert } from "assert";
import { describe, test } from "node:test";
import { runInNewContext } from "node:vm";
import { isEqual } from "./isEqual";

void describe("isEqual tests", () => {
  void test("matching cycles still compare the fields after the circular reference", () => {
    const left: Record<string, unknown> = {};
    const right: Record<string, unknown> = {};
    left.self = left;
    right.self = right;
    left.value = 1;
    right.value = 1;
    assert.equal(isEqual(left, right), true);
    assert.equal(isEqual(left, right, "trace"), false);
    assert.equal(isEqual(left, right, "quiet"), false);
    assert.equal(isEqual(left, right, "return-true"), true);
    assert.throws(() => isEqual(left, right, "error"), {
      message: "Circular reference detected in isEqual",
      name: "Error",
    });
    right.value = 2;
    assert.equal(isEqual(left, right), false);
  });

  void test("shared sibling references are not circular references", () => {
    const firstSharedValue = {};
    const secondSharedValue = {};
    const firstObject = { a: firstSharedValue, b: firstSharedValue };
    const secondObject = { a: secondSharedValue, b: secondSharedValue };
    assert.equal(isEqual(firstObject, secondObject), true);
    assert.equal(isEqual(firstObject, secondObject, "error"), true);
    assert.equal(isEqual(firstObject, { a: {}, b: { changed: true } }), false);

    assert.equal(isEqual({}, {}), true);
  });

  void test("a shared object graph visits each repeated reference once", () => {
    let valueReads = 0;
    let sharedGraph: object = {
      get value() {
        valueReads++;
        return 1;
      },
    };
    for (let depth = 0; depth < 10; depth++) {
      sharedGraph = [sharedGraph, sharedGraph];
    }

    assert.equal(isEqual({ sharedGraph }, { sharedGraph }), true);
    assert.equal(valueReads, 1);
  });

  void test("a shared chain stops at a mismatched ancestor after one read per link", () => {
    const left: { child: object | null } = { child: null };
    let sharedChain: object = left;
    let parentReads = 0;
    const depth = 100;
    for (let index = 0; index < depth; index++) {
      const parent = sharedChain;
      sharedChain = {
        get parent() {
          parentReads++;
          return parent;
        },
      };
    }
    left.child = sharedChain;

    assert.equal(isEqual(left, { child: sharedChain }), false);
    assert.equal(parentReads, depth);
  });

  void test("circular arrays must point back to corresponding ancestors", () => {
    const left: unknown[] = [];
    const right: unknown[] = [];
    left.push(left);
    right.push(right);
    assert.equal(isEqual(left, right), true);
    right[0] = left;
    assert.equal(isEqual(left, right), false);
    right[0] = [right];
    assert.equal(isEqual(left, right), false);
    assert.equal(isEqual(right, left), false);
    left[0] = [left];
    assert.equal(isEqual(left, right), true);
  });

  void test("a shared child must point back to corresponding ancestors", () => {
    const left: Record<string, unknown> = {};
    const right: Record<string, unknown> = {};
    left.child = right.child = { parent: left };
    assert.equal(isEqual(left, right), false);
    assert.equal(isEqual(right, left), false);
    assert.equal(isEqual(left, right, "quiet"), true);

    left.child = right.child = makeSet().add({ parent: left });
    assert.equal(isEqual(left, right), false);
    assert.equal(isEqual(right, left), false);

    assert.equal(isEqual([left.child, left], [right.child, right]), false);
    left.child = right.child = makeSet().add(left).add(right);
    assert.equal(isEqual(left, right), true);
  });

  void test("a shared set tries a mismatched entry only once", () => {
    const left: Record<string, unknown> = {};
    let reads = 0;
    left.child = makeSet().add({
      get parent() {
        return ++reads === 1 ? left : null;
      },
    });

    assert.equal(isEqual(left, { child: left.child }), false);
    assert.equal(reads, 1);
  });

  void test("isEqual", () => {
    const a = { a: 1, b: 2 };
    const b = { a: 1, b: 2 };
    const c = { a: 1, b: 3 };
    const d = { a: 1, b: 2, c: 3 };
    const e = { a: 1, b: 2, c: undefined };

    assert.equal(isEqual(a, b), true);
    assert.equal(isEqual(a, a), true);
    assert.equal(isEqual(a, c), false);
    assert.equal(isEqual(a, d), false);
    assert.equal(isEqual(a, e), false);

    const aa = [1, 2, 3];
    const bb = [1, 2, 3];
    const cc = [a, b, c];
    const dd = [a, b, c];
    const ee = [a, b, c, e];
    assert.equal(isEqual(a, aa), false);
    assert.equal(isEqual(aa, aa), true);
    assert.equal(isEqual(aa, bb), true);
    assert.equal(isEqual(cc, dd), true);
    assert.equal(isEqual(dd, ee), false);
    assert.equal(isEqual([{ a: { b: { c: 1 } } }], [{ a: { b: { c: 2 } } }]), false);
    assert.equal(isEqual([{ a: { b: { c: 1 } } }], [{ a: { b: { c: 1 } } }]), true);

    assert.equal(isEqual(NaN, NaN), true);

    const obj1 = { a: 1 };
    const obj2 = { nested: obj1 };
    const obj3 = { nested: obj1 };
    assert.equal(isEqual(obj2, obj3), true);

    assert.equal(isEqual([1, 2], { 0: 1, 1: 2, length: 2 }), false);
  });

  void test("sets match each value once, regardless of insertion order", () => {
    assert.equal(isEqual(makeSet().add(1), makeSet().add(2)), false);
    assert.equal(isEqual(makeSet().add(1), makeSet()), false);
    const first = makeSet().add(NaN).add({ id: 1 });
    const reordered = makeSet().add({ id: 1 }).add(NaN);
    assert.equal(isEqual(first, reordered), true);
    assert.equal(
      isEqual(makeSet().add({}).add({}), makeSet().add({}).add({ id: 1 })),
      false,
    );
    assert.equal(isEqual(makeSet(), {}), false);
  });

  void test("maps match key-value pairs by value, regardless of insertion order", () => {
    const sharedKey = { id: 1 };
    const first = makeMap().set(sharedKey, [1]).set({ id: 1 }, [2]);
    const reordered = makeMap().set(sharedKey, [2]).set({ id: 1 }, [1]);
    assert.equal(isEqual(first, reordered), true);
    reordered.set(sharedKey, [1]);
    assert.equal(isEqual(first, reordered), false);
    assert.equal(
      isEqual(makeMap().set(1, undefined), makeMap().set(2, undefined)),
      false,
    );
    assert.equal(isEqual(makeMap(), makeSet()), false);
    assert.equal(isEqual({}, makeMap()), false);
  });

  void test("nested maps and sets use the existing circular reference modes", () => {
    const first = makeMap();
    const second = makeMap();
    first.set("self", makeSet().add(first));
    second.set("self", makeSet().add(second));
    assert.equal(isEqual(first, second), true);
    assert.equal(isEqual(first, second, "quiet"), false);
    assert.equal(isEqual(first, second, "return-true"), true);
  });

  void test("built-in values and plain objects match distinct collection entries", () => {
    const first = makeSet().add({}).add(new Date(0)).add(new Date(1));
    const reordered = makeSet().add(new Date(1)).add({}).add(new Date(0));
    assert.equal(isEqual(first, reordered), true);
    assert.equal(
      isEqual(makeMap().set(new Date(0), 1), makeMap().set({}, 1)),
      false,
    );
    assert.equal(isEqual({}, /a/), false);
    assert.equal(isEqual(new ArrayBuffer(0), {}), false);
    assert.equal(isEqual({}, new Uint8Array()), false);
  });

  void test("maps and sets compare their own enumerable properties", () => {
    const withId = (collection: object, id: number) =>
      Object.assign(collection, { id });
    assert.equal(isEqual(withId(makeSet(), 1), withId(makeSet(), 2)), false);
    assert.equal(isEqual(withId(makeMap(), 1), withId(makeMap(), 2)), false);
    assert.equal(isEqual(withId(makeMap(), 1), withId(makeMap(), 1)), true);
  });

  void test("maps and sets compare entries across realms", () => {
    const local = makeMap().set(1, makeSet().add(2));
    const foreign: unknown = runInNewContext("new Map([[1, new Set([2])]])");
    assert.equal(isEqual(local, foreign), true);
    assert.equal(isEqual(foreign, local), true);
    assert.equal(
      isEqual(foreign, runInNewContext("new Map([[1, new Set([3])]])")),
      false,
    );
    assert.equal(
      isEqual(foreign, runInNewContext("new Map([[2, new Set([2])]])")),
      false,
    );
  });

  void test("isEqual special types", () => {
    assert.equal(isEqual(new Date("2024-01-01"), new Date("2024-01-01")), true);
    assert.equal(isEqual(new Date("2024-01-01"), new Date("2024-01-02")), false);

    assert.equal(isEqual(/abc/gi, /abc/gi), true);
    assert.equal(isEqual(/abc/g, /abc/i), false);

    const buffer1 = Buffer.from([1, 2, 3]);
    const buffer2 = Buffer.from([1, 2, 3]);
    const buffer3 = Buffer.from([1, 2, 4]);
    assert.equal(isEqual(buffer1, buffer2), true);
    assert.equal(isEqual(buffer1, buffer3), false);

    const arr1 = new Uint8Array([1, 2, 3]);
    const arr2 = new Uint8Array([1, 2, 3]);
    const arr3 = new Uint8Array([1, 2, 4]);
    assert.equal(isEqual(arr1, arr2), true);
    assert.equal(isEqual(arr1, arr3), false);

    const ab1 = new ArrayBuffer(4);
    const ab2 = new ArrayBuffer(4);
    const ab3 = new ArrayBuffer(8);
    const view1 = new Uint8Array(ab1);
    view1.set([1, 2, 3, 4]);
    const view2 = new Uint8Array(ab2);
    view2.set([1, 2, 3, 4]);
    const view3 = new Uint8Array(ab3);
    view3.set([1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(isEqual(ab1, ab2), true);
    assert.equal(isEqual(ab1, ab3), false);
  });
});

const makeSet = () => new Set<unknown>();
const makeMap = () => new Map<unknown, unknown>();
