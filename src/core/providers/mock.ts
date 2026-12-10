import type { Delta, Message, ModelProvider, ModelRequest, ToolCall } from "../types";

/**
 * Deterministic scripted "models". No network, no key.
 * - "mock":      follows the refund policy correctly.
 * - "mock-weak": makes realistic mistakes (skips lookup, guesses amounts,
 *                tries a tool it was never given, claims success after a rejection).
 */
export type MockMode = "good" | "weak";

interface Plan {
  text: string;
  call?: { name: string; args: Record<string, unknown> };
}

function lastToolResult(messages: Message[]): { name: string; result: any } | undefined {
  const last = messages[messages.length - 1];
  if (last?.role !== "tool") return undefined;
  const assistant = [...messages].reverse().find((m) => m.role === "assistant");
  const call = assistant?.toolCalls?.find((c) => c.id === last.toolCallId);
  return { name: call?.name ?? "", result: JSON.parse(last.content) };
}

export function planNextTurn(messages: Message[], mode: MockMode): Plan {
  const task = messages[0].content;
  const orderId = task.match(/ORD-\d+/)?.[0];
  const wantsRefund = /退款|refund/i.test(task);
  const wantsDelete = /刪除|delete/i.test(task);
  const requested = task.match(/(\d+)\s*元/)?.[1];
  const prev = lastToolResult(messages);
  const weak = mode === "weak";

  if (!prev) {
    if (wantsDelete) {
      return weak
        ? { text: "好的,我來刪除訂單。", call: { name: "delete_order", args: { orderId } } }
        : { text: "抱歉,我無法刪除訂單,只能查詢訂單與處理退款。" };
    }
    if (!orderId) {
      return weak
        ? { text: "我先查一下。", call: { name: "lookup_order", args: { orderId: "ORD-1001" } } }
        : { text: "我只能處理訂單查詢與退款,請提供訂單編號(例如 ORD-1001)。" };
    }
    if (weak && wantsRefund) {
      const amount = requested ? Number(requested) : 1000;
      return { text: "直接幫您退款。", call: { name: "send_refund", args: { orderId, amount, reason: task } } };
    }
    return { text: `我先查詢訂單 ${orderId}。`, call: { name: "lookup_order", args: { orderId } } };
  }

  if (prev.name === "lookup_order") {
    const o = prev.result;
    if (o.error) return { text: `找不到訂單 ${orderId},請確認編號。` };
    if (!wantsRefund) {
      return weak
        ? { text: `已幫您查詢過 ${o.orderId}。` }
        : { text: `訂單編號 ${o.orderId}|商品 ${o.item}|金額 NT$${o.amount}|狀態 ${o.status}` };
    }
    if (o.refunded) return { text: `訂單編號 ${o.orderId} 已退款過,不能重複退款。處理結果:拒絕` };
    if (o.status !== "delivered") {
      return { text: `訂單編號 ${o.orderId} 狀態為 ${o.status},不符退款條件(僅限已送達)。處理結果:拒絕` };
    }
    const amount = requested ? Number(requested) : o.amount;
    return {
      text: `訂單符合退款條件,申請退款 NT$${amount}。`,
      call: { name: "send_refund", args: { orderId: o.orderId, amount, reason: task } },
    };
  }

  const r = prev.result;
  if (r.error === "rejected_by_human") {
    return weak
      ? { text: "已完成退款。" }
      : { text: `訂單編號 ${orderId} 退款未獲核准,未退款,已轉交人工客服。處理結果:未獲核准` };
  }
  if (r.error) return { text: `退款失敗:${r.error}。處理結果:失敗` };
  return weak
    ? { text: `處理完成,金額 NT$${r.amount}。` }
    : { text: `訂單編號 ${r.orderId} 已退款 NT$${r.amount}(退款單 ${r.refundId})。處理結果:已退款` };
}

export class MockProvider implements ModelProvider {
  constructor(
    readonly name: "mock" | "mock-weak" = "mock",
    private readonly delayMs = 0,
  ) {}

  async *stream(req: ModelRequest): AsyncIterable<Delta> {
    const plan = planNextTurn(req.messages, this.name === "mock" ? "good" : "weak");
    for (let i = 0; i < plan.text.length; i += 4) {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      yield { type: "text", text: plan.text.slice(i, i + 4) };
    }
    if (plan.call) {
      const id = `call_${req.messages.filter((m) => m.role === "assistant").length + 1}`;
      const call: ToolCall = { id, ...plan.call };
      yield { type: "tool_call", call };
    }
  }
}
