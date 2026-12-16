import { strict as assert } from "assert";
import { describe, test } from "node:test";
import { WAL, type WALConfig, type WALItem } from "./WAL";
import { isEmpty, pickKeys } from "./util";

describe("util func tests", () => {
  test("WAL merges and sends every Object.prototype name as an independent id", async () => {
    const ids = [
      ...Object.getOwnPropertyNames(Object.prototype),
      "prototype",
      "ordinary",
    ];
    const changes: WALItem[] = [];
    const sent: WALItem[] = [];
    for (const id of ids) {
      changes.push(
        { current: { id, synced: 1 }, delta: { first: id } },
        { current: { id, synced: 2 }, delta: { last: id } },
      );
    }
    const config: WALConfig = {
      id_fields: ["id"],
      synced_field: "synced",
      throttle: 1,
      batch_size: ids.length,
      historyAgeSeconds: 0.05,
      onSend: async (_, items) => {
        sent.push(...items);
      },
    };
    const wal = new WAL(config);
    const sending = wal.addData(changes);
    assert.equal(wal.getPendingItems().length, ids.length);
    await sending;
    assert.equal(sent.length, ids.length);
    assert.equal(wal.isSending(), false);
    assert.deepEqual(wal.getPendingItems(), []);
    const next = new WAL(config);
    for (const id of ids) {
      const item = sent.find(({ current }) => current.id === id);
      assert(item);
      assert.deepEqual(item.delta, { first: id, last: id });
      assert(wal.isInHistory({ id, synced: 2 }));
      assert(!next.isInHistory({ id, synced: 2 }));
      const target =
        Object.getOwnPropertyDescriptor(Object.prototype, id)?.value ??
        Object.prototype;
      assert.equal(Object.hasOwn(target, "current"), false);
      assert.equal(Object.hasOwn(target, "delta"), false);
    }
    await next.addData([{ current: { id: "next", synced: 100 } }]);
    assert.equal(sent.at(-1)?.current.id, "next");
    assert.equal(next.isSending(), false);
  });

  test("empty checks and projections only read own properties", () => {
    const empty: Record<string, unknown> = Object.create({ inherited: true });
    assert.equal(isEmpty(empty), true);
    assert.equal(isEmpty({ ["__proto__"]: null }), false);
    const keys = ["__proto__", "constructor", "toString", "inherited"];
    assert.deepEqual(pickKeys(empty, keys), {});
    assert.deepEqual(pickKeys(empty, keys, false), {
      ["__proto__"]: undefined,
      constructor: undefined,
      toString: undefined,
      inherited: undefined,
    });
  });

  test("WAL", async () => {
    let error: any;
    let runs = 0;

    await new Promise<boolean>((resolve) => {
      /** TEST THIS AT END - will exit process */
      const w = new WAL({
        id_fields: ["a", "b"],
        synced_field: "c",
        onSend: async (d) => {
          runs++;

          if (d[0]?.a !== "a" || d[3]?.a !== "z" || d[2]?.b !== "zbb") {
            error = error || { msg: "WAL sorting failed", data: d };
          }

          assert.equal(error, undefined);
          if (runs === 1) {
            resolve(true);
          }
        },
        throttle: 100,
        batch_size: 50,
      });

      w.addData([
        { current: { a: "a", b: "bbb", c: "1" } },
        { current: { a: "e", b: "zbb", c: "1" } },
        { current: { a: "e", b: "ebb", c: "1" } },
        { current: { a: "z", b: "bbb", c: "1" } },
      ]);
    });
  });
  test("WAL merges multiple updates for same id before send", async () => {
    const sent: any[] = [];

    const w = new WAL({
      id_fields: ["id"],
      synced_field: "c",
      throttle: 50,
      batch_size: 50,
      onSend: async (batch, fullItems) => {
        sent.push({ batch, fullItems });
      },
    });

    await w.addData([
      {
        initial: { id: "r1", c: 1, n: 1, x: 10 },
        current: { id: "r1", c: 1, n: 1, x: 11 },
      },
      {
        current: { id: "r1", c: 2, n: 2, x: 11 },
      },
    ]);

    await sleep(20);

    assert.equal(sent.length, 1);
    assert.equal(sent[0].batch.length, 1);
    assert.deepEqual(sent[0].batch[0], { id: "r1", c: 2, n: 2, x: 11 });
    assert.deepEqual(sent[0].fullItems[0].current, {
      id: "r1",
      c: 2,
      n: 2,
      x: 11,
    });
  });

  test("WAL splits into batches and throttles follow-up sends", async () => {
    const calls: any[][] = [];
    let completed = 0;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Timed out waiting for batched sends")),
        2000,
      );

      const w = new WAL({
        id_fields: ["a", "b"],
        synced_field: "c",
        throttle: 40,
        batch_size: 2,
        onSend: async (batch) => {
          calls.push(batch);
          completed++;
          if (completed === 3) {
            clearTimeout(timeout);
            resolve();
          }
        },
      });

      w.addData([
        { current: { a: "z", b: "1", c: 2 } },
        { current: { a: "a", b: "2", c: 1 } },
        { current: { a: "a", b: "1", c: 1 } },
        { current: { a: "m", b: "1", c: 2 } },
        { current: { a: "b", b: "1", c: 1 } },
      ]);
    });

    assert.deepEqual(
      calls.map((c) => c.length),
      [2, 2, 1],
    );

    const flattened = calls.flat();
    assert.deepEqual(
      flattened.map((r) => `${r.c}.${r.a}.${r.b}`),
      ["1.a.1", "1.a.2", "1.b.1", "2.m.1", "2.z.1"],
    );
  });

  test("WAL isSending reflects in-flight and drained states", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });

    const w = new WAL({
      id_fields: ["id"],
      synced_field: "c",
      throttle: 20,
      batch_size: 10,
      onSend: async () => {
        await gate;
      },
    });

    const sendPromise = w.addData([{ current: { id: "r1", c: 1 } }]);
    await sleep(10);

    assert.equal(w.isSending(), true);

    release();
    await sendPromise;
    await sleep(10);

    assert.equal(w.isSending(), false);
  });

  test("WAL history expires and accepts a second __proto__ batch", async () => {
    const id = "__proto__";
    const row = { [id]: id, synced: 101, toString: "ok" };
    const wal = new WAL({
      id_fields: [id],
      synced_field: "synced",
      throttle: 1,
      batch_size: 10,
      historyAgeSeconds: 0.05,
      onSend: async () => {},
    });

    assert.deepEqual(wal.getIdObj(row), { [id]: id });
    assert.deepEqual(wal.getDeltaObj(row), { synced: 101, toString: "ok" });
    await wal.addData([{ current: row }]);
    assert.equal(wal.isInHistory(row), true);
    const updated = { ...row, synced: 102 };
    assert.equal(wal.isInHistory(updated), false);

    await sleep(80);
    assert.equal(wal.isInHistory(row), false);
    await wal.addData([{ current: updated }]);
    assert.equal(wal.isInHistory(updated), true);
    assert.equal(wal.isSending(), false);
  });

  test("WAL forwards onSend error to onSendEnd", async () => {
    const expectedError = new Error("send failed");
    let receivedError: unknown = undefined;

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Timed out waiting for onSendEnd with error")),
        1500,
      );

      const w = new WAL({
        id_fields: ["id"],
        synced_field: "c",
        throttle: 20,
        batch_size: 10,
        onSend: async () => {
          throw expectedError;
        },
        onSendEnd: (_batch, _fullItems, error) => {
          receivedError = error;
          clearTimeout(timeout);
          resolve();
        },
      });

      w.addData([{ current: { id: "r1", c: 1 } }]);
    });

    assert.equal(receivedError, expectedError);
  });

  test("WAL throws if orderBy fields are missing from items", async () => {
    const w = new WAL({
      id_fields: ["id"],
      synced_field: "c",
      throttle: 20,
      batch_size: 10,
      orderBy: [
        { fieldName: "missingField", tsDataType: "string", asc: true },
        { fieldName: "id", tsDataType: "string", asc: true },
      ],
      onSend: async () => {},
    });

    await assert.rejects(async () => {
      await w.addData([
        { current: { id: "a", c: 1 } },
        { current: { id: "b", c: 1 } },
      ]);
    });
  });
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
