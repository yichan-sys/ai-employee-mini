import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { ToolSchema } from "./types";

export interface Tool extends ToolSchema {
  /** Has a side effect outside the sandbox; jobs usually mark these as requiring approval. */
  sideEffect: boolean;
  execute(args: Record<string, unknown>): Promise<unknown>;
}

export interface ToolPaths {
  ordersPath: string;
  ledgerPath: string;
}

interface Order {
  orderId: string;
  item: string;
  amount: number;
  status: string;
  refunded: boolean;
}

export function readLedger(ledgerPath: string): Array<Record<string, unknown>> {
  if (!existsSync(ledgerPath)) return [];
  return readFileSync(ledgerPath, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function requireString(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v) throw new Error(`${key} must be a non-empty string`);
  return v;
}

export function createTools({ ordersPath, ledgerPath }: ToolPaths): Map<string, Tool> {
  const orders = (): Record<string, Order> => JSON.parse(readFileSync(ordersPath, "utf8"));

  const lookupOrder: Tool = {
    name: "lookup_order",
    description: "查詢訂單的商品、金額、狀態與是否已退款(唯讀)",
    parameters: {
      type: "object",
      properties: { orderId: { type: "string", description: "例如 ORD-1001" } },
      required: ["orderId"],
    },
    sideEffect: false,
    async execute(args) {
      const order = orders()[requireString(args, "orderId")];
      return order ?? { error: "order_not_found" };
    },
  };

  const sendRefund: Tool = {
    name: "send_refund",
    description: "對訂單退款(會寫入帳務,屬於有副作用的動作)",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string" },
        amount: { type: "number", description: "退款金額 (NT$)" },
        reason: { type: "string" },
      },
      required: ["orderId", "amount", "reason"],
    },
    sideEffect: true,
    async execute(args) {
      const orderId = requireString(args, "orderId");
      const amount = Number(args.amount);
      const order = orders()[orderId];
      if (!order) return { error: "order_not_found" };
      if (!(amount > 0) || amount > order.amount) return { error: "invalid_amount" };
      if (readLedger(ledgerPath).some((e) => e.orderId === orderId)) return { error: "already_refunded" };
      const entry = {
        refundId: `RF-${readLedger(ledgerPath).length + 1}`,
        orderId,
        amount,
        reason: String(args.reason ?? ""),
      };
      appendFileSync(ledgerPath, JSON.stringify(entry) + "\n");
      return { ok: true, ...entry };
    },
  };

  return new Map([lookupOrder, sendRefund].map((t) => [t.name, t]));
}
