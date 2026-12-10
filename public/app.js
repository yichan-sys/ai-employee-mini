"use strict";

const $ = (id) => document.getElementById(id);
const STATE_LABEL = {
  running: "執行中",
  waiting_approval: "等待核准",
  completed: "已完成",
  max_steps: "超過步數上限",
  failed: "失敗",
};
const EVENT_LABEL = {
  run_started: "開始執行",
  model_turn: "模型回覆",
  tool_call: "提出工具呼叫",
  tool_blocked: "工具被擋下",
  approval_requested: "要求核准",
  approval_decision: "核准決定",
  tool_result: "工具結果",
  run_finished: "結束",
};

let employee = null;
let runId = null;
let source = null;

async function api(path, options) {
  const res = await fetch(path, options && { ...options, headers: { "content-type": "application/json" } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

async function init() {
  const [template, tools] = await Promise.all([api("/api/template"), api("/api/tools")]);
  $("f-name").value = template.name;
  $("f-role").value = template.role;
  $("f-goals").value = template.goals.join("\n");
  for (const tool of tools) {
    const row = document.createElement("tr");
    const name = document.createElement("td");
    name.textContent = tool.name;
    name.title = tool.description;
    row.append(name, checkboxCell(`allow-${tool.name}`, template.allowedTools.includes(tool.name)));
    row.append(checkboxCell(`approve-${tool.name}`, template.approvalRequired.includes(tool.name)));
    row.dataset.tool = tool.name;
    $("tool-rows").append(row);
  }
}

function checkboxCell(id, checked) {
  const cell = document.createElement("td");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.id = id;
  box.checked = checked;
  cell.append(box);
  return cell;
}

function readSpec() {
  const rows = [...document.querySelectorAll("#tool-rows tr")];
  const allowed = rows.filter((r) => r.querySelector("[id^=allow-]").checked).map((r) => r.dataset.tool);
  return {
    name: $("f-name").value,
    role: $("f-role").value,
    goals: $("f-goals").value.split("\n").map((s) => s.trim()).filter(Boolean),
    allowedTools: allowed,
    approvalRequired: rows.filter((r) => r.querySelector("[id^=approve-]").checked).map((r) => r.dataset.tool),
    outputFields: ["訂單編號", "處理結果"],
  };
}

$("create-btn").onclick = async () => {
  $("create-error").classList.add("hidden");
  try {
    employee = await api("/api/employees", { method: "POST", body: JSON.stringify(readSpec()) });
    $("employee-info").textContent = `已建立:${employee.spec.name}(${employee.id.slice(0, 8)})`;
    $("employee-info").classList.remove("hidden");
    $("run-btn").disabled = false;
  } catch (err) {
    $("create-error").textContent = `建立失敗:${err.message}`;
    $("create-error").classList.remove("hidden");
  }
};

$("run-btn").onclick = async () => {
  closeStream();
  $("stream").textContent = "";
  $("approval").classList.add("hidden");
  $("final").classList.add("hidden");
  $("log-table").classList.add("hidden");
  $("run-btn").disabled = true;
  const run = await api(`/api/employees/${employee.id}/runs`, {
    method: "POST",
    body: JSON.stringify({ task: $("task").value }),
  });
  runId = run.id;
  $("log-btn").disabled = false;
  source = new EventSource(`/api/runs/${runId}/events`);
  source.onmessage = (msg) => handleEvent(JSON.parse(msg.data));
};

function handleEvent(e) {
  const out = $("stream");
  if (e.type === "text") out.textContent += e.text;
  if (e.type === "tool_call") out.textContent += `\n→ ${e.name}(${JSON.stringify(e.args)})\n`;
  if (e.type === "tool_result") out.textContent += `← ${JSON.stringify(e.result)}\n`;
  if (e.type === "state") setState(e.state);
  if (e.type === "approval_required") {
    $("approval-tool").textContent = e.name;
    $("approval-args").textContent = JSON.stringify(e.args, null, 2);
    $("approval").dataset.callId = e.callId;
    $("approval").classList.remove("hidden");
  }
  if (e.type === "final") {
    $("final-text").textContent = e.text;
    $("final").classList.remove("hidden");
  }
}

function setState(state) {
  const badge = $("run-state");
  badge.textContent = STATE_LABEL[state];
  badge.className = `badge ${state}`;
  if (state !== "running" && state !== "waiting_approval") {
    closeStream();
    $("run-btn").disabled = false;
  }
  if (state !== "waiting_approval") $("approval").classList.add("hidden");
}

function closeStream() {
  if (source) source.close();
  source = null;
}

async function decide(decision) {
  const callId = $("approval").dataset.callId;
  $("approval").classList.add("hidden");
  await api(`/api/runs/${runId}/approvals/${callId}`, { method: "POST", body: JSON.stringify({ decision }) });
}
$("approve-btn").onclick = () => decide("approved");
$("reject-btn").onclick = () => decide("rejected");

$("log-btn").onclick = async () => {
  const entries = await api(`/api/runs/${runId}/log`);
  const body = $("log-rows");
  body.replaceChildren();
  entries.forEach((entry, i) => {
    const detail = entry.decision
      ? `決定:${entry.decision === "approved" ? "核准" : "拒絕"}`
      : entry.args
        ? JSON.stringify(entry.args)
        : entry.result
          ? JSON.stringify(entry.result)
          : entry.note || "";
    const row = document.createElement("tr");
    row.dataset.event = entry.event;
    for (const text of [i + 1, entry.actor, EVENT_LABEL[entry.event], entry.tool || "", detail]) {
      const cell = document.createElement("td");
      cell.textContent = text;
      row.append(cell);
    }
    body.append(row);
  });
  $("log-table").classList.remove("hidden");
};

init();
