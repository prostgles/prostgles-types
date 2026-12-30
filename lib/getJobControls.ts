import { getFunctionInputVariants } from "./functionInput";
import type { ClientServerFunction } from "./index";
import {
  getJobControlInputOperations,
  type JobControlOperation,
  type JobStatus,
} from "./jobControl";
import { getKeys, isObject, omitKeys } from "./util";

/** Resolve the callable input and allowed statuses for each published operation. */
export const getJobControls = ({
  method,
  target,
}: {
  method: ClientServerFunction;
  target: "sourceRow" | "run";
}) => {
  const controls: JobControl[] = [];
  const { jobControl, inputSchema } = method;
  if (!jobControl || !inputSchema) {
    return controls;
  }
  const variants = getFunctionInputVariants(inputSchema);
  for (const operation of getKeys(jobControl.operations)) {
    const statuses = jobControl.operations[operation];
    const fields = variants.find(
      (variant) =>
        (target === "sourceRow" ? variant.row : variant.jobId) &&
        (!variant.operation ||
          getJobControlInputOperations(variant)?.includes(operation)),
    );
    if (!statuses || !fields) {
      continue;
    }
    const control: ClientServerFunction = {
      ...method,
      jobControl: { ...jobControl, operations: { [operation]: statuses } },
      inputSchema: fields.operation ? omitKeys(fields, ["operation"]) : fields,
      run:
        fields.operation ?
          (args) => method.run({ ...args, operation })
        : method.run,
    };
    const { params } = fields;
    const hasParams =
      typeof params === "object" &&
      isObject(params.type) &&
      Object.keys(params.type).length > 0;
    controls.push({ operation, statuses, method: control, hasParams });
  }
  return controls;
};

export type JobControl = {
  operation: JobControlOperation;
  statuses: readonly JobStatus[];
  method: ClientServerFunction;
  hasParams: boolean;
};
