import {
  isEqual,
  pickKeys,
  type AnyObject,
  type TS_COLUMN_DATA_TYPES,
} from "./index";

/* Replication */
export type SyncTableInfo = {
  id_fields: string[];
  synced_field: string;
  throttle: number;
  batch_size: number;
};

export type BasicOrderBy = {
  fieldName: string;
  /**
   * Used to ensure numbers are not left as strings in some cases
   */
  tsDataType: TS_COLUMN_DATA_TYPES;
  asc: boolean;
}[];

export type WALConfig = SyncTableInfo & {
  /**
   * Fired when new data is added and there is no sending in progress
   */
  onSendStart?: () => any;
  /**
   * Fired on each data send batch
   */
  onSend: (items: AnyObject[], fullItems: WALItem[]) => Promise<any>;
  /**
   * Fired after all data was sent or when a batch error is thrown
   */
  onSendEnd?: (
    batch: AnyObject[],
    fullItems: WALItem[],
    error?: unknown,
  ) => any;

  /**
   * Order by which the items will be synced. Defaults to [synced_field, ...id_fields.sort()]
   */
  orderBy?: BasicOrderBy;

  /**
   * Defaults to 2 seconds
   */
  historyAgeSeconds?: number;

  DEBUG_MODE?: boolean;

  id?: string;
};
export type WALItem = {
  initial?: AnyObject;
  delta?: AnyObject;
  current: AnyObject;
};
export type WALItemsObj = Record<string, WALItem>;

/**
 * Used to throttle and combine updates sent to server
 * This allows a high rate of optimistic updates on the client
 */
export class WAL {
  /**
   * Instantly merged records for prepared for update
   */
  private readonly changed = new Map<string, WALItem>();

  /**
   * Batch of records (removed from this.changed) that are currently being sent
   */
  private readonly sending = new Map<string, WALItem>();

  /**
   * Historic data used to reduce data pushes from server to client
   */
  private readonly sentHistory = new Map<string, AnyObject>();

  private options: WALConfig;

  constructor(args: WALConfig) {
    this.options = { ...args, id_fields: [...args.id_fields].sort() };
    if (!this.options.orderBy) {
      const { synced_field, id_fields } = this.options;
      this.options.orderBy = [synced_field, ...id_fields].map((fieldName) => ({
        fieldName,
        tsDataType: fieldName === synced_field ? "number" : "string",
        asc: true,
      }));
    }
  }

  sort = (a?: AnyObject, b?: AnyObject): number => {
    const { orderBy } = this.options;
    if (!orderBy || !a || !b) return 0;

    return (
      orderBy
        .map((ob) => {
          /* TODO: add fullData to changed items + ensure orderBy is in select */
          if (
            !Object.hasOwn(a, ob.fieldName) ||
            !Object.hasOwn(b, ob.fieldName)
          ) {
            throw `Replication error: \n   some orderBy fields missing from data`;
          }
          let v1 = ob.asc ? a[ob.fieldName] : b[ob.fieldName],
            v2 = ob.asc ? b[ob.fieldName] : a[ob.fieldName];

          let vNum = +v1 - +v2,
            vStr =
              v1 < v2 ? -1
              : v1 == v2 ? 0
              : 1;
          return ob.tsDataType === "number" && Number.isFinite(vNum) ?
              vNum
            : vStr;
        })
        .find((v) => v) || 0
    );
  };

  isSending(): boolean {
    const result =
      this.isOnSending || this.sending.size > 0 || this.changed.size > 0;
    if (this.options.DEBUG_MODE) {
      console.log(this.options.id, " CHECKING isSending ->", result);
    }
    return result;
  }

  /**
   * Used by server to avoid unnecessary data push to client.
   * This can happen due to the same data item having been previously pushed by the client
   */
  isInHistory = (item: AnyObject): boolean => {
    if (!item) throw "Provide item";
    const itemSyncVal = item[this.options.synced_field];
    if (!Number.isFinite(+itemSyncVal))
      throw "Provided item Synced field value is missing/invalid ";

    const existing = this.sentHistory.get(this.getIdStr(item));
    const existingSyncVal = existing?.[this.options.synced_field];
    if (existing) {
      if (!Number.isFinite(+existingSyncVal))
        throw "Provided historic item Synced field value is missing/invalid";
      if (+existingSyncVal === +itemSyncVal) {
        return true;
      }
    }
    return false;
  };

  getIdStr(d: AnyObject): string {
    return getSyncRowKey(d, this.options.id_fields);
  }
  getIdObj(d: AnyObject): AnyObject {
    return pickKeys(d, this.options.id_fields, false);
  }
  getDeltaObj(d: AnyObject): AnyObject {
    const keys = Object.keys(d).filter(
      (key) => !this.options.id_fields.includes(key),
    );
    return pickKeys(d, keys, false);
  }

  addData = (data: WALItem[]) => {
    if (!this.changed.size) {
      this.options.onSendStart?.();
    }

    data.forEach(({ initial, current, delta }) => {
      if (!current) {
        throw "Expecting { current: object, initial?: object }";
      }
      const idStr = this.getIdStr(current);
      const previous = this.changed.get(idStr);
      this.changed.set(idStr, {
        initial: previous ? previous.initial : initial,
        current: { ...previous?.current, ...current },
        delta: { ...previous?.delta, ...delta },
      });
    });
    return this.sendItems();
  };

  /* Replay the in-flight batch before newer queued edits to the same row. */
  getPendingItems = (): WALItem[] => [
    ...this.sending.values(),
    ...this.changed.values(),
  ];

  isOnSending = false;
  isSendingTimeout?: ReturnType<typeof setTimeout> = undefined;
  willDeleteHistory?: ReturnType<typeof setTimeout> = undefined;
  private sendItems = async () => {
    const {
      DEBUG_MODE,
      onSend,
      onSendEnd,
      batch_size,
      throttle,
      historyAgeSeconds = 2,
    } = this.options;

    if (this.isSendingTimeout || this.sending.size || !this.changed.size) {
      return;
    }

    const batch = [...this.changed]
      .sort(([, a], [, b]) => this.sort(a.current, b.current))
      .slice(0, batch_size);
    for (const [key, item] of batch) {
      this.sending.set(key, item);
      this.changed.delete(key);
    }

    const walBatch = batch.map(([, item]) => ({
      ...item,
      current: { ...item.current },
    }));
    const batchItems = walBatch.map(({ initial, current }) => {
      const keys = Object.keys(current).filter(
        (key) =>
          key === this.options.synced_field ||
          this.options.id_fields.includes(key) ||
          !isEqual(
            initial && Object.hasOwn(initial, key) ? initial[key] : undefined,
            current[key],
          ),
      );
      return pickKeys(current, keys, false);
    });

    if (DEBUG_MODE) {
      console.log(
        this.options.id,
        " SENDING lr->",
        batchItems[batchItems.length - 1],
      );
    }

    // Throttle next data send
    if (!this.isSendingTimeout) {
      this.isSendingTimeout = setTimeout(() => {
        this.isSendingTimeout = undefined;
        if (this.changed.size) {
          this.sendItems();
        }
      }, throttle);
    }

    let error: any;
    this.isOnSending = true;
    try {
      /* Deleted data should be sent normally through await db.table.delete(...) */
      await onSend(batchItems, walBatch); //, deletedData);

      /**
       * Keep history if required
       */
      if (historyAgeSeconds) {
        for (const [key, item] of batch) {
          this.sentHistory.set(key, item.current);
        }
        /**
         * Delete history after some time
         */
        if (!this.willDeleteHistory) {
          this.willDeleteHistory = setTimeout(() => {
            this.willDeleteHistory = undefined;
            this.sentHistory.clear();
          }, historyAgeSeconds * 1000);
        }
      }
    } catch (err) {
      error = err;
      console.error("WAL onSend failed:", err, batchItems, walBatch);
    }
    this.isOnSending = false;

    this.sending.clear();
    if (DEBUG_MODE) {
      console.log(
        this.options.id,
        " SENT lr->",
        batchItems[batchItems.length - 1],
      );
    }
    if (this.changed.size) {
      this.sendItems();
    } else {
      if (onSendEnd) onSendEnd(batchItems, walBatch, error);
    }
  };
}

/* Keep numeric IDs equivalent to their PostgreSQL string form and preserve composite boundaries. */
export const getSyncRowKey = (
  row: AnyObject,
  idFields: readonly string[],
): string => {
  const values = idFields.map((field) =>
    Object.hasOwn(row, field) ? String(row[field]) : undefined,
  );
  return values.length === 1 ? String(values[0]) : JSON.stringify(values);
};
