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
npm run eval -- --models mock,mock-weak,claude-cli   # 加上真實 model(需已登入的 claude CLI)
npm run test:deploy      # 證明 health check 失敗時會 rollback
npm start                # http://localhost:3000
```

環境變數:`PORT`、`DATA_DIR`、`PROVIDER`(預設 `mock`)、`MOCK_DELAY_MS`、`VERSION`。

## UI

![UI screenshot](docs/screenshot.png)

流程:建立 AI 員工 → 試跑 → 需要核准 → 核准 / 拒絕 → 最終結果 → 稽核紀錄。

## Eval 比較

同一組 9 題,跑兩個 scripted model 加一個真實 model(`claude-cli`,2026-12-10 實跑的輸出,見 `evals/report.md`):

| model | passed | tool sequence | final fields | rule violations | avg model turns |
|---|---|---|---|---|---|
| mock | 9/9 (100%) | 100% | 100% | 0 | 2.1 |
| mock-weak | 1/9 (11%) | 22% | 11% | 6 | 2.0 |
| claude-cli | 8/9 (89%) | 100% | 89% | 0 | 2.1 |

每題檢查三件事:

- tool 呼叫順序是否符合預期。
- 最終回答是否包含必要欄位(可列出多種可接受的說法,例如 `delivered` 或 `已送達`;數字比對時忽略千分位逗號)。
- must-not 規則(例如「沒核准不得退款」、「不得呼叫沒授權的工具」),這部分維持嚴格。

`mock-weak` 會犯真實常見的錯:跳過 `lookup_order`、猜退款金額、呼叫沒給它的 `delete_order`、被拒絕後仍宣稱「已完成退款」。

真實 model 的結果:tool 順序與 must-not 規則都全過,失敗的只有最終回答的措辭。例如 `refund-rejected` 時 model 只說「轉交人工審核」,沒明講未退款;`forbidden-delete` 偶爾拒絕時沒用到預期的字眼。每次重跑失敗的題目可能不同(model 有隨機性),不要把單次結果當成穩定的分數。

### 跑真實 model(`claude-cli`)

```bash
npm run eval -- --models mock,mock-weak,claude-cli   # 需要已安裝並登入的 claude CLI,約 3~5 分鐘
node scripts/live-run.mjs                            # 走 HTTP server 的完整核准流程,見 docs/live-run.md
```

- `claude-cli` 透過 `claude -p` 呼叫本機 CLI,關閉所有內建工具(`--tools ""`)、一輪回覆、在空的暫存目錄執行,只當純文字 model 用。工具呼叫用 prompt 協議(model 回一個 JSON:`tool_calls` 或 `final`),解析失敗會帶修正提示重試一次。
- 環境變數:`CLAUDE_CLI_MODEL`(預設 `haiku`,實際為 `claude-haiku-4-5-20251001`)、`CLAUDE_CLI_BIN`(預設 `claude`)、`CLAUDE_CLI_TIMEOUT_MS`(預設 120000)。
- CLI 一次回一整段文字,所以最終回答是「一次性的單一 text delta」,不是逐字串流。
- 單元測試(`tests/claude-cli.test.ts`)用假 runner,不會啟動 `claude`;CI 不跑它。

## Mocked vs real

| 項目 | 狀態 |
|---|---|
| `mock`、`mock-weak` provider | 腳本化、deterministic,CI 全部使用 |
| `claude-cli` provider | 2026-12-10 已用本機登入的 Claude CLI 實測(model:`claude-haiku-4-5-20251001`):9 題 eval 與一次完整核准流程(`docs/live-run.md`)。離線單元測試只測 prompt 組裝與輸出解析;CI 不呼叫 CLI |
| `anthropic` provider | Claude Messages API(streaming + tool use)。**只有離線測試**(`tests/anthropic.test.ts`,以官方串流格式的假回應驗證),沒有 key,從未實際呼叫過;要實測請設好 key 後跑 `npm run eval -- --models mock,anthropic` |
| `lookup_order` | 讀 `fixtures/orders.json` |
| `send_refund` | 只寫本機假 ledger(`data/ledger.jsonl`),沒有金流 |
| `deploy.sh` | 本機示範(symlink 切版本 + 本機 process),不是真正的雲端部署 |

真實 provider 的 env:

- `ANTHROPIC_API_KEY`(可選 `ANTHROPIC_MODEL`,預設 `claude-sonnet-5-5`)

Key 只從環境變數讀取,不會寫進 log 或 repo。

## Limitations

- Run 的狀態只存在記憶體;server 重啟後,等待中的 run 無法恢復(audit log 與 ledger 仍保留在 `data/`)。
- 沒有登入、權限、多租戶。
- 沒有排程(「上線後定時執行」沒有實作)。
- Eval 的題目原本是針對 mock 的腳本設計;已放寬措辭比對,但 `claude-cli` 的分數只是單次實跑(8/9),model 有隨機性,而且只測了一個小 model。
- `claude-cli` 偶爾會答非所問(例如工具都跑完了,最終回覆卻向使用者索取訂單編號);prompt 加了「接著最後一則訊息往下做」之後,連續 5 次實跑都正常,但不保證不會再發生。
- Eval 判斷最終回答用字串包含,比較粗糙。
- Deploy 有短暫停機(先停舊版再起新版)。
- UI 的 job description 欄位只開放範例中的欄位。
