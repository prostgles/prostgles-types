import { strict as assert } from "assert";
import { describe, test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  type AnyObject,
  type DBSchema,
  type DeleteParams,
  type FullFilter,
  type Select,
  type SelectParams,
  type TableHandler,
  type TableHandlerForColumns,
  type UpsertDataToPGCast,
} from "./index";
import {
  getSerialisableError,
  getTextPatch,
  isObject,
  safeStringify,
  type TextPatch,
  unpatchText,
} from "./util";

describe("util func tests", () => {
  void test("getSerialisableError preserves aggregate errors and cross-realm causes", () => {
    const failure: unknown = runInNewContext(`
      const cause = new TypeError("Invalid input");
      new AggregateError([cause], "Failed", { cause });
    `);
    assert.ok(isObject(failure));
    Object.defineProperty(failure, "stack", {
      get: () => assert.fail("Excluded stacks should not be read"),
    });

    const expectedCause = { name: "TypeError", message: "Invalid input" };
    assert.deepEqual(getSerialisableError(failure), {
      name: "AggregateError",
      message: "Failed",
      errors: [expectedCause],
      cause: expectedCause,
    });
    assert.equal(safeStringify(failure), "{}");
  });

  void test("getSerialisableError excludes hidden credentials and skips getters", () => {
    class Client {
      get code() {
        return assert.fail("Inherited getters should not be read");
      }
    }
    const client = Object.defineProperty(new Client(), "password", {
      value: "private",
    });
    const failure = Object.assign(new Error("Disconnected"), {
      client,
      code: "ECONNRESET",
    });
    Object.defineProperty(failure, "secret", { value: "private" });
    Object.defineProperty(failure, "detail", {
      enumerable: true,
      get: () => assert.fail("Custom getters should not be read"),
    });
    Object.defineProperty(failure, "toJSON", {
      get: () => assert.fail("Serialization hooks should not be read"),
    });
    assert.deepEqual(getSerialisableError(failure), {
      name: "Error",
      message: "Disconnected",
      client: {},
      code: "ECONNRESET",
    });
  });

  void test("getSerialisableError preserves map keys, set values and nested errors", () => {
    const details: unknown = runInNewContext(`
      const reasons = new Set([false, 2, 3n, new Error("Invalid")]);
      reasons.add(reasons);
      new Map([[{ id: 1 }, reasons]]);
    `);
    const reasons: unknown[] = [
      false,
      2,
      "3",
      { name: "Error", message: "Invalid" },
      "[Circular]",
    ];
    assert.deepEqual(getSerialisableError(details), [[{ id: 1 }, reasons]]);
  });

  void test("only ancestor references are circular", () => {
    const detail = { status: 400 };
    const failure: Record<string, unknown> = {
      expected: detail,
      actual: detail,
    };
    failure.self = failure;
    const expected = { expected: detail, actual: detail, self: "[Circular]" };
    assert.deepEqual(getSerialisableError(failure), expected);
    assert.equal(safeStringify(failure), JSON.stringify(expected));

    const failures: unknown[] = [failure];
    failures.push(failures);
    Object.defineProperty(failures, 2, {
      enumerable: true,
      get: () => assert.fail("Array getters should not be read"),
    });
    assert.deepEqual(getSerialisableError(failures), [
      expected,
      "[Circular]",
      null,
    ]);
  });

  void test("getSerialisableError includes inherited DOMException fields and optional stacks", () => {
    const error = new DOMException("Cancelled", "AbortError");
    const expected = {
      name: error.name,
      message: error.message,
      code: error.code,
    };
    assert.deepEqual(getSerialisableError(error), expected);
    assert.deepEqual(getSerialisableError(error, true), {
      ...expected,
      stack: error.stack,
    });
  });

  test("getTextPatch", () => {
    let failed = -1;
    const vals = [
      { o: "ad awd awd awb", n: "a12b" },
      { o: "ab", n: "zzzzzzzzdqw q32e3qz" },
      { o: "ab", n: "12ab" },
      { o: "ab", n: "a12" },
      { o: "", n: "a12b" },
      { o: "ab", n: "" },
      { o: "ab", n: null },
      { o: null, n: "a12b" },
      { o: "ab123", n: "ab123" },
    ];

    vals.map(({ o, n }, i) => {
      const patch = getTextPatch(o as any, n as any) as TextPatch;
      // console.log(o, patch)
      const unpatched = unpatchText(o, patch);
      // console.log(o, unpatched, n)
      if (unpatched !== n) {
        failed = i;
      }
    });

    let error: any;
    if (failed > -1) {
      error = { msg: "unpatchText failed for:", data: vals[failed] };
    }
    assert.equal(error, undefined);
  });

  test("Types", () => {
    /**
     * Type tests
     */
    () => {
      type Fields = {
        id: number;
        name: number;
        public: number;
        $rowhash: string;
        added_day: any;
      };
      const r: Fields = 1 as any;
      const sel1: Select = {
        id: 1,
        name: 1,
        public: 1,
        $rowhash: 1,
        added_day: { $day: [] },
      };
      const sel2: Select<{ id: number; name: number; public: number }> = {
        id: 1,
        name: 1,
        public: 1,
        $rowhash: 1,
        dsds: { $countAll: [] },
      };
      const sel3: Select<{ id: number; name: number; public: number }> = "";
      const sel4: Select<{ id: number; name: number; public: number }> = "*";
      const sel12: Select = {
        id: 1,
        name: 1,
        public: 1,
        $rowhash: 1,
        dsds: { $countAll: [] },
      };
      const sel13: Select = "";
      const sel14: Select = "*";

      const fRow: FullFilter<Fields, {}> = {
        $rowhash: { $in: [""] },
      };
      const emptyFilter: FullFilter<Fields, {}> = {};

      const sel32: Select = {
        dwa: 1,
      };

      const sel = {
        a: 1,
        $rowhash: 1,
        dwadwA: { $round: [5] },
      } as const;

      const sds: Select = sel;
      const sds01: Select = "";
      const sds02: Select = "*";
      const sds03: Select = {};
      const sds2: Select<{ a: number }> = sel;

      const s001: Select = {
        h: { $ts_headline: ["name", "abc81", { lang: "simple" }] },
        hh: { $ts_headline: ["name", "abc81"] },
        added: "$date_trunc",
        // addedY: { $date_trunc: ["added"] },
      };

      //@ts-expect-error
      const badSel: Select = {
        a: 1,
        b: 0,
      };

      //@ts-expect-error
      const badSel1: Select<{ a: number }, {}> = {
        b: 1,
        a: 1,
      };

      const sds3: Select<{ a: number }> = {
        // "*": 1,
        // a: "$funcName",
        a: { $countAll: [] },
        $rowhashD: { $countAll: [] },
        // dwadwa: 1, //{ dwa: []}
      };

      const sel1d: Select = {
        dwada: 1,
        $rowhash: 1,
        dwawd: { $round: [12] },
      };

      const sel1d2: Select<AnyObject> = ["a"];

      const deletePar: DeleteParams = {
        returning: {
          id: 1,
          name: 1,
          public: 1,
          $rowhash: 1,
          added_day: { $day: ["added"] },
        },
      };
    };
  });

  test("More Type tests", () => {
    async () => {
      type GSchema = {
        tbl1: {
          is_view: false;
          columns: {
            col1: string;
            col2: string;
          };
          delete: true;
          select: true;
          insert: true;
          update: true;
        };
      };

      type TableDef = { h: number; b?: number; c?: number };
      const tableHandler: TableHandlerForColumns<TableDef> = undefined as any;
      tableHandler.insert({ h: 1, c: 2 });

      type DBOFullyTyped<Schema = void> =
        Schema extends DBSchema ?
          {
            [tov_name in keyof Schema]: TableHandler<Schema, tov_name>;
          }
        : Record<string, TableHandler>;

      type TypedFFilter = FullFilter<GSchema["tbl1"]["columns"], GSchema>;
      const schemaFFilter: TypedFFilter = { col1: "dd" };
      const fullFilter: FullFilter<void, void> = schemaFFilter;

      const ffFunc = (f: FullFilter<void, void>) => {};
      ffFunc(schemaFFilter);

      const dbo = {} as DBOFullyTyped<GSchema>;
      const funcData = { $merge: [] };
      const noRow = await dbo.tbl1.update({}, { col1: "" });
      //@ts-expect-error
      noRow.length;
      //@ts-expect-error
      noRow.col1;

      const someData = await dbo.tbl1.find(
        {},
        { select: { col1: 1 }, orderBy: { col1: -1 } },
      );

      const noRowFunc = await dbo.tbl1.update({}, { col1: "" });

      const oneRow = await dbo.tbl1.update(
        {},
        { col1: "" },
        { returning: "*", multi: false },
      );
      //@ts-expect-error
      oneRow?.length;
      //@ts-expect-error
      oneRow.col1;
      oneRow?.col1;

      const manyRows = await dbo.tbl1.update(
        {},
        { col1: "" },
        { returning: "*" },
      );
      //@ts-expect-error
      manyRows?.col1;
      manyRows?.at(0)?.col1;

      // @ts-expect-error scalar columns do not support JSON merge
      const noIRow = await dbo.tbl1.insert({ col1: "", col2: { $merge: [] } });
      //@ts-expect-error
      noIRow.length;
      //@ts-expect-error
      noIRow.col1;

      const irow = await dbo.tbl1.insert(
        // @ts-expect-error scalar columns do not support JSON merge
        { col1: "", col2: funcData },
        { returning: "*" },
      );
      //@ts-expect-error
      irow.length;
      irow.col1;

      const irowFunc = await dbo.tbl1.insert(
        // @ts-expect-error scalar columns do not support JSON merge
        { col1: funcData, col2: "" },
        { returning: "*" },
      );

      const irows = await dbo.tbl1.insertMany([{ col1: "", col2: "" }], {
        returning: "*",
      });
      //@ts-expect-error
      irows.col1;
      irows.length;

      const filter: FullFilter<GSchema["tbl1"]["columns"], GSchema> = {};

      const filterCheck = <F extends FullFilter<void, void> | undefined>(
        f: F,
      ) => {};
      filterCheck(filter);

      const t: UpsertDataToPGCast<GSchema["tbl1"]["columns"]> = {} as any;
      const d: UpsertDataToPGCast<AnyObject> = t;
      const fup = (a: UpsertDataToPGCast<AnyObject>) => {};
      fup(t);

      // const f = <A extends TableHandler["count"]>(a: A) => {};
      const f = (s: TableHandler) => {};
      const th: TableHandler<GSchema, "tbl1"> = {} as any;
      // f(th)

      const sp: SelectParams<GSchema["tbl1"]["columns"]> = { select: {} };
      const sf = (sp: SelectParams) => {};
      sf(sp);
      // const sub: TableHandler["count"] = dbo.tbl1.count

      /**
       * Upsert data funcs
       */
      const gdw: UpsertDataToPGCast<{ a: number; z: number }> = {
        // @ts-expect-error scalar columns do not support JSON merge
        a: { $merge: [] },
        // @ts-expect-error scalar columns do not support JSON merge
        z: { $merge: [] },
      };
      const gdwn: UpsertDataToPGCast<{ a: number; z: number }> = {
        a: 2,
        // @ts-expect-error scalar columns do not support JSON merge
        z: { $merge: [] },
      };
      const gdw1: UpsertDataToPGCast<{ a: number; z: number }> = { a: 1, z: 2 };
      const gdw1Opt: UpsertDataToPGCast<{ a: number; z?: number }> = {
        a: 1,
        z: 2,
      };
      const gdw2: UpsertDataToPGCast<{ a: number; z: number }> = {
        // @ts-expect-error scalar columns do not support JSON merge
        a: { $merge: [] },
        // @ts-expect-error scalar columns do not support JSON merge
        z: { $merge: [] },
      };
      const missingKey: UpsertDataToPGCast<{ a: number; z: number }> = {
        //@ts-expect-error
        z: 1,
        //@ts-expect-error
        z: { dwa: [] },
      };
      //@ts-expect-error
      const missingKey2: UpsertDataToPGCast<{ a: number; z: number }> = {
        z: 1,
      };
      // ra(schema);

      const dboFullyTyped = {} as DBOFullyTyped<{
        mcp_server_tool_calls: {
          columns: {
            called_at?: string;
            chat_id?: null | number;
            duration: {
              years?: number;
              months?: number;
              days?: number;
              hours?: number;
              minutes?: number;
              seconds?: number;
              milliseconds?: number;
            };
            error?: any;
            id?: number;
            input?: any;
            mcp_server_config_id?: null | number;
            mcp_server_name?: null | string;
            mcp_tool_approval_requests_id?: null | number;
            mcp_tool_name: string;
            output?: any;
            user_id?: null | string;
          };
        };
      }>;

      void dboFullyTyped.mcp_server_tool_calls.insert({
        duration: { milliseconds: 2 },

        //@ts-expect-error
        calledd: new Date(),

        mcp_server_name: "serverName",
        mcp_tool_name: "toolName",
        input: undefined as Record<string, unknown> | undefined,
        output: {},
        error: null,
        chat_id: 1,
        user_id: "user.id",
        mcp_tool_approval_requests_id: 1,
      });

      void dboFullyTyped.mcp_server_tool_calls.insert({
        duration: { milliseconds: 2 },

        mcp_server_name: "serverName",
        mcp_tool_name: "toolName",
        input: undefined as Record<string, unknown> | undefined,
        output: {},
        error: null,
        chat_id: 1,
        user_id: "user.id",
        mcp_tool_approval_requests_id: 1,

        mcp_server_tool_calls: [
          {
            duration: { milliseconds: 2 },

            //@ts-expect-error
            calledd: new Date(),

            mcp_server_name: "serverName",
            mcp_tool_name: "toolName",
            input: undefined as Record<string, unknown> | undefined,
            output: {},
            error: null,
            chat_id: 1,
            user_id: "user.id",
            mcp_tool_approval_requests_id: 1,
          },
        ],
      });
    };
  });
});
