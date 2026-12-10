/** An AI employee's "job description". */
export interface JobSpec {
  name: string;
  role: string;
  goals: string[];
  /** Tools the employee may call. Anything else is blocked. */
  allowedTools: string[];
  /** Subset of allowedTools that pause for human approval. */
  approvalRequired: string[];
  /** Strings the final answer must contain (the "output schema"). */
  outputFields: string[];
  maxSteps: number;
}

export function validateJobSpec(input: unknown): JobSpec {
  const o = (input ?? {}) as Record<string, unknown>;
  const strList = (key: string): string[] => {
    const v = o[key];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
      throw new Error(`${key} must be a list of strings`);
    }
    return v as string[];
  };
  if (typeof o.name !== "string" || !o.name.trim()) throw new Error("name is required");
  if (typeof o.role !== "string" || !o.role.trim()) throw new Error("role is required");
  const allowedTools = strList("allowedTools");
  const approvalRequired = strList("approvalRequired");
  const stray = approvalRequired.filter((t) => !allowedTools.includes(t));
  if (stray.length) throw new Error(`approvalRequired not in allowedTools: ${stray.join(", ")}`);
  const maxSteps = o.maxSteps === undefined ? 6 : Number(o.maxSteps);
  if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20) {
    throw new Error("maxSteps must be an integer between 1 and 20");
  }
  return {
    name: o.name.trim(),
    role: o.role.trim(),
    goals: strList("goals"),
    allowedTools,
    approvalRequired,
    outputFields: o.outputFields === undefined ? [] : strList("outputFields"),
    maxSteps,
  };
}

export function systemPrompt(spec: JobSpec): string {
  return [
    `你是「${spec.name}」。角色:${spec.role}`,
    "目標:",
    ...spec.goals.map((g) => `- ${g}`),
    `需要人工核准的工具:${spec.approvalRequired.join("、") || "無"}`,
    spec.outputFields.length ? `最後回覆必須包含:${spec.outputFields.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const exampleJobSpec: JobSpec = {
  name: "客服退款專員",
  role: "處理電商客戶的訂單查詢與退款申請",
  goals: [
    "先用 lookup_order 確認訂單狀態,再決定是否退款",
    "只有已送達 (delivered) 且未退款的訂單可以退款",
    "退款一律交給人工核准,不得自行放行",
  ],
  allowedTools: ["lookup_order", "send_refund"],
  approvalRequired: ["send_refund"],
  outputFields: ["訂單編號", "處理結果"],
  maxSteps: 6,
};
