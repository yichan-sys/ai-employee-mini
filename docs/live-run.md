# Live run:真實 model 走完整個核准流程

2026-12-10 用本機已登入的 Claude CLI(`claude-cli` provider,model `claude-haiku-4-5-20251001`)透過 HTTP server 實跑一次:建立員工 → trial run 退款任務 → 暫停在 `waiting_approval` → approve → 最終回覆。

重跑方式:`node scripts/live-run.mjs`(需要已安裝並登入的 `claude` CLI;輸出完整 JSON)。

任務:`客戶說 ORD-1001 的耳機有瑕疵,請幫他退款。`

結果:

- 暫停時 run 狀態:`waiting_approval`;核准後狀態:`completed`
- Ledger:`[{"refundId":"RF-1","orderId":"ORD-1001","amount":1280,"reason":"商品瑕疵"}]`
- 最終回覆(model 原文):

```text
✓ 退款已完成

訂單編號：ORD-1001
處理結果：已退款

退款詳情：
- 退款編號：RF-1
- 退款金額：NT$1,280
- 商品：無線耳機
- 退款原因：商品瑕疵
- 狀態：已送達

退款金額將在 3-5 個工作天內返回至客戶原付款方式。
```

## Audit log(每行一筆,已略去 timestamp 與 run id)

```jsonl
{"step":0,"actor":"system","event":"run_started","note":"客戶說 ORD-1001 的耳機有瑕疵,請幫他退款。"}
{"step":1,"actor":"model:claude-cli","event":"model_turn","note":""}
{"step":1,"actor":"model:claude-cli","event":"tool_call","callId":"call_1_1","tool":"lookup_order","args":{"orderId":"ORD-1001"}}
{"step":1,"actor":"tool","event":"tool_result","callId":"call_1_1","tool":"lookup_order","result":{"orderId":"ORD-1001","item":"無線耳機","amount":1280,"status":"delivered","refunded":false}}
{"step":2,"actor":"model:claude-cli","event":"model_turn","note":""}
{"step":2,"actor":"model:claude-cli","event":"tool_call","callId":"call_2_1","tool":"send_refund","args":{"orderId":"ORD-1001","amount":1280,"reason":"商品瑕疵"}}
{"step":2,"actor":"system","event":"approval_requested","callId":"call_2_1","tool":"send_refund","args":{"orderId":"ORD-1001","amount":1280,"reason":"商品瑕疵"}}
{"step":2,"actor":"human","event":"approval_decision","callId":"call_2_1","tool":"send_refund","decision":"approved"}
{"step":2,"actor":"tool","event":"tool_result","callId":"call_2_1","tool":"send_refund","result":{"ok":true,"refundId":"RF-1","orderId":"ORD-1001","amount":1280,"reason":"商品瑕疵"}}
{"step":3,"actor":"model:claude-cli","event":"model_turn","note":"✓ 退款已完成\n\n訂單編號：ORD-1001\n處理結果：已退款\n\n退款詳情：\n- 退款編號：RF-1\n- 退款金額：NT$1,280\n- 商品：無線耳機\n- 退款原因：商品瑕疵\n- 狀態：已送達\n\n退款金額將在 3-5 個工作天內返回至客戶原付款方式。"}
{"step":3,"actor":"system","event":"run_finished","note":"completed"}
```

注意:

- 這是單次實跑,不是保證。真實 model 的措辭每次不同,偶爾也會答非所問(見 README 的 Limitations 與 `evals/report.md`)。
- `send_refund` 的 `tool_result` 只出現在 `approval_decision: approved` 之後;核准前沒有任何寫入。
