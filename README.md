# ai-employee-mini

一個縮小版的「AI 員工」平台,用來示範怎麼建立、測試、評測、上線 AI agent。

30 秒說明:

- 寫一份 **job description**(角色、目標、可用工具、哪些動作要人工核准)。
- 先 **trial run**,看串流輸出;遇到有副作用的動作(退款)會停下來等人 **approve / reject**。
- 每一步都寫進 append-only 的 **audit log**,出問題可以回頭查。
- 固定的 **eval** 題庫可以拿不同 model 比較品質。
- 附 **deploy script**:備份、啟動新版、health check、失敗自動 rollback。

預設用 `mock` provider,不需要 API key,全部離線可跑。

## 工作習慣 → 對應位置

| 工作習慣 | 在哪裡 |
|---|---|
| 用 job description 建立 AI 員工 | `src/core/jobspec.ts`、UI 的「建立 AI 員工」 |
| Agent loop、tool use、步數上限 | `src/core/agent.ts` |
| Allowlist 擋掉未授權工具 | `AgentRun.dispatch()`;`tests/agent.test.ts` |
| 人工核准(暫停 / 恢復) | `waiting_approval` 狀態、`AgentRun.resume()` |
| Audit / execution log | `src/core/audit.ts`、`GET /api/runs/:id/log`、UI「稽核紀錄」 |
| 用真實瀏覽器走完整流程 | `e2e/flow.spec.ts`(含 reject path) |
| 讀 log 找 bug、先寫失敗測試再修 | `docs/bugfix-walkthrough.md`、`git log`(`test: reproduce` → `fix:`) |
| 固定題庫比較不同 model | `evals/cases.json`、`evals/run.ts`、`evals/report.md` |
| 自動備份 + health check + 自動 rollback | `scripts/deploy.sh`、`scripts/deploy.test.sh`、`/health` |
| 多個 model provider | `src/core/providers/` |

## Quick start

需要 Node 20 以上(CI 用 22)。

```bash
npm i
npm test                 # unit tests (node:test)
npx playwright install chromium   # 第一次跑 e2e 前
npm run e2e              # Playwright 瀏覽器流程
npm run eval -- --models mock,mock-weak   # 題庫比較,輸出 evals/report.md
npm run test:deploy      # 證明 health check 失敗時會 rollback
npm start                # http://localhost:3000
```

環境變數:`PORT`、`DATA_DIR`、`PROVIDER`(預設 `mock`)、`MOCK_DELAY_MS`、`VERSION`。

## UI

![UI screenshot](docs/screenshot.png)

流程:建立 AI 員工 → 試跑 → 需要核准 → 核准 / 拒絕 → 最終結果 → 稽核紀錄。

## Eval 比較

同一組 9 題,跑兩個 scripted model(真實輸出,見 `evals/report.md`):

| model | passed | tool sequence | final fields | rule violations | avg model turns |
|---|---|---|---|---|---|
| mock | 9/9 (100%) | 100% | 100% | 0 | 2.1 |
| mock-weak | 1/9 (11%) | 22% | 11% | 6 | 2.0 |

每題檢查三件事:

- tool 呼叫順序是否符合預期。
- 最終回答是否包含必要欄位。
- must-not 規則(例如「沒核准不得退款」、「不得呼叫沒授權的工具」)。

`mock-weak` 會犯真實常見的錯:跳過 `lookup_order`、猜退款金額、呼叫沒給它的 `delete_order`、被拒絕後仍宣稱「已完成退款」。

想比較真實 model:`npm run eval -- --models mock,anthropic`(需要對應 env,見下)。

## Mocked vs real

| 項目 | 狀態 |
|---|---|
| `mock`、`mock-weak` provider | 腳本化、deterministic,CI 全部使用 |
| `anthropic`、`openai`、`gemini`、`grok`、`muse`、`ollama` provider | 依官方文件格式寫的實作(streaming + tool use)。**沒有實際打過任何 live API**(沒有 key)。`openai`、`gemini`、`grok`、`muse` 有離線 fixture 測試;`anthropic`、`ollama` 目前沒有 |
| `lookup_order` | 讀 `fixtures/orders.json` |
| `send_refund` | 只寫本機假 ledger(`data/ledger.jsonl`),沒有金流 |
| `deploy.sh` | 本機示範(symlink 切版本 + 本機 process),不是真正的雲端部署 |

真實 provider(用 `--models gemini,grok,muse` 之類選擇;範本見 `.env.example`):

| provider | 必要 env | 可選 env | 預設 model | 測試 |
|---|---|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` | `claude-sonnet-4-5` | 無(not exercised) |
| `openai` | `OPENAI_API_KEY` | `OPENAI_MODEL`、`OPENAI_BASE_URL` | `gpt-4o-mini` | fixture-tested, not called live |
| `gemini` | `GEMINI_API_KEY` | `GEMINI_MODEL`、`GEMINI_BASE_URL` | `gemini-3.8-flash` | fixture-tested, not called live |
| `grok` | `XAI_API_KEY` | `XAI_MODEL`、`XAI_BASE_URL` | `grok-4.7` | fixture-tested, not called live |
| `muse` | `MODEL_API_KEY` | `MUSE_MODEL`、`MUSE_BASE_URL` | `muse-spark-1.3` | fixture-tested, not called live |
| `ollama` | (本機) | `OLLAMA_HOST`、`OLLAMA_MODEL` | `llama3.1` | 無(not exercised) |

- `openai`、`gemini`、`muse` 共用同一個 OpenAI 相容的 Chat Completions 實作(`OpenAICompatProvider`:base URL + key env + 預設 model 可設定)。`gemini` 走官方的 OpenAI 相容端點 `generativelanguage.googleapis.com/v1beta/openai`;`muse` 走 Meta Model API `api.meta.ai/v1`。
- `grok` 走 xAI 的 Responses API(`/v1/responses`),因為官方文件把 Chat Completions 標為 deprecated。
- 測試在 `tests/providers.test.ts`:stub `fetch`,用依官方文件格式寫的 fixture 驗證 URL、auth header、delta / tool call 對應、錯誤訊息不含 key。**fixture 是照文件手寫的,不是實際錄到的回應**;官方文件沒給完整範例的地方(例如 xAI / Gemini 串流中 tool call 的 chunk 細節)可能與實際不同。

Key 只從環境變數讀取,不會寫進 log 或 repo。

## Limitations

- Run 的狀態只存在記憶體;server 重啟後,等待中的 run 無法恢復(audit log 與 ledger 仍保留在 `data/`)。
- 沒有登入、權限、多租戶。
- 沒有排程(「上線後定時執行」沒有實作)。
- Eval 的 mock 題目是針對 mock 的腳本設計,分數只示範比較流程,不代表真實 model 的表現。
- Eval 判斷最終回答用字串包含,比較粗糙。
- Deploy 有短暫停機(先停舊版再起新版)。
- UI 的 job description 欄位只開放範例中的欄位。
