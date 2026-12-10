# Bug fix walkthrough: 被拒絕的核准,第二次 resume 時工具仍被執行

流程:讀 audit log 找到症狀 → 先寫會失敗的測試 → 修 → 驗證。
對應 commit:`test: reproduce ... (fails)` 與 `fix: ignore decisions on approvals that are no longer pending`。

## 1. 症狀

情境:使用者在 UI 按了「拒絕」,之後又有一次「核准」送到同一個 call(連點、網路重送、兩個審核人)。

預期:拒絕後工具永遠不會執行。
實際:`send_refund` 被執行,ledger 多了一筆退款。

## 2. Audit log 怎麼讓問題現形

把 run 的 JSONL(`GET /api/runs/:id/log`)依序讀下來,摘錄:

```
human   approval_decision  call_2  decision=rejected
tool    tool_result        call_2  {"error":"rejected_by_human"}
model   model_turn
system  run_finished                              <- run 已經結束
human   approval_decision  call_2  decision=approved   <- 結束後又出現決定
tool    tool_result        call_2  {"ok":true,"refundId":"RF-1",...}   <- 工具被執行
model   model_turn
system  run_finished                              <- 同一個 run 結束兩次
```

三個線索:

- 同一個 `callId` 有兩筆 `approval_decision`。
- `run_finished` 之後還有新事件。
- 同一個 `callId` 先 `rejected_by_human`,後來又有成功的 `tool_result`。

只看 UI 或 ledger 很難知道「為什麼」;audit log 直接給出事件順序,定位到 `resume()` 沒有檢查這個 call 是否還在等待核准。

## 3. 先寫會失敗的測試

`tests/resume-twice.test.ts`,3 個案例:

1. 拒絕後再核准,必須拋錯、ledger 為空、audit 只記一次決定。
2. 核准後再 resume,必須拋錯、只執行一次。
3. 同時送出「拒絕」與「核准」,只有第一個生效。

修之前的結果(commit `test: reproduce ...`):

```
not ok 1 - a rejected approval cannot be approved afterwards   Missing expected rejection.
not ok 2 - an approved call cannot be resumed a second time    Missing expected rejection.
not ok 3 - two concurrent decisions on the same call: ...
# tests 3  pass 0  fail 3
```

## 4. 修正

`src/core/agent.ts` 的 `resume()`:

```ts
const call = this.pending.get(callId);
if (this.state !== "waiting_approval" || !call) throw new Error(`no pending approval for call ${callId}`);
this.pending.delete(callId);
```

重點:

- 檢查與「領取」(`pending.delete`)在第一個 `await` 之前同步完成,所以同時進來的兩個請求只有一個能通過。
- 改用 `pending`(還在等人的 call)當依據,不再用 `turn.calls`(整個回合的 call,永遠查得到)。
- 伺服器已把這個錯誤轉成 HTTP 409。

## 5. 驗證

| | 修之前 | 修之後 |
|---|---|---|
| `resume-twice.test.ts` | 0/3 通過 | 3/3 通過 |
| 全部 unit tests | 21 通過、3 失敗 | 24/24 通過 |
| 拒絕後再核准的 ledger | 1 筆退款 | 0 筆 |
| 同一 callId 的 `approval_decision` | 2 筆 | 1 筆 |

重現方式:`git checkout <test commit> && npm test`(會失敗),再 `git checkout <fix commit> && npm test`(通過)。
