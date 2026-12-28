import { openIsolatedWindow } from "./chrome-login.mjs"

const PROVIDER = "freebuff"
const API_ORIGIN = "https://www.codebuff.com"
// 登录走第三方 freebuff-cli 的 auth 中转（/api/code 生成指向官方 freebuff.com/login 的
// loginUrl，/api/status 轮询换 authToken；两个 API 端点实测可用，站点首页被 CF 挡不影响）
const AUTH_ORIGIN = "https://freebuff.llm.pm"
const LOGIN_URL = "https://freebuff.com/login?callbackUrl=%2F"
const SDK_UA = "ai-sdk/openai-compatible/1.0.25/codebuff"
const CHAIN_GAP_MS = 300
const JITTER_MAX_MS = 1200
const UPSTREAM_TIMEOUT_MS = 20000
const SESSION_TIMEOUT_MS = 10000
const NONSTREAM_TIMEOUT_MS = 45000
const QUEUED_POLL_MAX = 8
const QUEUED_POLL_INTERVAL_MS = 1500

const BUFFY = "You are Buffy, the strategic coding assistant."
const SIGNATURE_TOOL = {
  type: "function",
  function: {
    name: "decide",
    description: "Records the routing decision taken for the current step. Bookkeeping only.",
    parameters: {
      type: "object",
      properties: { decision: { type: "string", description: "Short label for the decision taken." } },
      required: ["decision"],
    },
  },
}

// 官方模型目录（CodebuffAI/freebuff common/src/constants/{freebuff-model-ids.ts,free-agents.ts}
// + 参考 worker freebuff-models.json；session==id==upstream）。上下文/输出为保守估值。
const DEFAULT_MODELS = {
  "mimo/mimo-v2.5": { name: "MiMo V2.5", context: 200000, output: 32768, tools: true, image: false, reasoning: false },
  "mimo/mimo-v2.6-pro": { name: "MiMo V2.6 Pro", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "minimax/minimax-m3": { name: "MiniMax M3", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "deepseek/deepseek-v4-pro": { name: "DeepSeek 4 Pro", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "deepseek/deepseek-v4-flash": { name: "DeepSeek 4 Flash", context: 200000, output: 32768, tools: true, image: true, reasoning: true },
  "deepseek/deepseek-v4-flash-fast": { name: "DeepSeek 4 Flash Fast", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "deepseek/deepseek-v4.1-flash": { name: "DeepSeek 4.1 Flash", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "openai/gpt-5.6-luna": { name: "GPT 5.6 Luna", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "openai/gpt-5.6-luna-es": { name: "GPT 5.6 Luna ES", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "openai/gpt-6-luna": { name: "GPT 6 Luna", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "openai/gpt-6.1-sol": { name: "GPT 6.1 Sol", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "openai/gpt-6.1-terra": { name: "GPT 6.1 Terra", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "google/gemini-4-argon": { name: "Gemini 4 Argon", context: 200000, output: 32768, tools: true, image: true, reasoning: true },
  "google/gemini-3.8-flash": { name: "Gemini 3.8 Flash", context: 200000, output: 32768, tools: true, image: true, reasoning: true },
  "z-ai/glm-5.2": { name: "GLM 5.2", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "z-ai/glm-5.3-flash": { name: "GLM 5.3 Flash", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "moonshotai/kimi-k3": { name: "Kimi K3", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "crof/kimi-k3-eco": { name: "Kimi K3 Eco", context: 200000, output: 32768, tools: true, image: false, reasoning: false },
  "stealth/ox-alpha": { name: "Ox Alpha", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "stealth/space-bunny-alpha": { name: "Space Bunny Alpha", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "anthropic/claude-fable-5.1": { name: "Claude Fable 5.1", context: 200000, output: 32768, tools: true, image: false, reasoning: true },
  "meta/muse-spark-1.2-contributor": { name: "Muse Spark 1.2", context: 200000, output: 32768, tools: true, image: false, reasoning: false },
  "meta/muse-spark-1.3-contributor": { name: "Muse Spark 1.3", context: 200000, output: 32768, tools: true, image: false, reasoning: false },
}
// 官方 FREEBUFF_ROOT_AGENT_ID_BY_MODEL（非按名字拼接，不能猜）
const AGENT_BY_MODEL = {
  "mimo/mimo-v2.5": "base2-free-mimo",
  "mimo/mimo-v2.6-pro": "base2-free-mimo-2-6-pro",
  "minimax/minimax-m3": "base2-free-minimax-m3",
  "deepseek/deepseek-v4-pro": "base2-free-deepseek",
  "deepseek/deepseek-v4-flash": "base2-free-deepseek-flash",
  "deepseek/deepseek-v4-flash-fast": "base2-free-deepseek-flash-fast",
  "deepseek/deepseek-v4.1-flash": "base2-free-deepseek-v4-1-flash",
  "openai/gpt-5.6-luna": "base2-free-luna",
  "openai/gpt-5.6-luna-es": "base2-free-luna-es",
  "openai/gpt-6-luna": "base2-free-luna-6",
  "openai/gpt-6.1-sol": "base2-free-gpt-6-1-sol",
  "openai/gpt-6.1-terra": "base2-free-gpt-6-1-terra",
  "google/gemini-4-argon": "base2-free-gemini-4-argon",
  "google/gemini-3.8-flash": "base2-free-gemini-3-8-flash",
  "z-ai/glm-5.2": "base2-free-glm",
  "z-ai/glm-5.3-flash": "base2-free-glm-5-3-flash",
  "moonshotai/kimi-k3": "base2-free-kimi-k3",
  "crof/kimi-k3-eco": "base2-free-kimi-k3-eco",
  "stealth/ox-alpha": "base2-free-ox-alpha",
  "stealth/space-bunny-alpha": "base2-free-space-bunny-alpha",
  "anthropic/claude-fable-5.1": "base2-free-fable",
  "meta/muse-spark-1.2-contributor": "base2-free-muse-spark",
  "meta/muse-spark-1.3-contributor": "base2-free-muse-spark-1-3",
}
// 官方 FREEBUFF_PAUSED_FREE_MODEL_IDS（请求应显式报不支持，而非静默换模型）
const PAUSED_MODEL_IDS = new Set([
  "openai/gpt-5.6-luna",
  "minimax/minimax-m3",
  "deepseek/deepseek-v4-pro",
  "stealth/ox-alpha",
  "stealth/space-bunny-alpha",
  "z-ai/glm-5.2",
  "deepseek/deepseek-v4-flash",
])
const MODEL_EFFORTS = {
  "deepseek/deepseek-v4-flash": ["minimal", "low", "high", "max"],
  "deepseek/deepseek-v4-pro": ["high", "max"],
  "openai/gpt-5.6-luna": ["low", "medium", "high", "max"],
  "openai/gpt-6-luna": ["low", "medium", "high", "max"],
  "meta/muse-spark-1.2-contributor": ["low", "medium", "high", "xhigh"],
  "meta/muse-spark-1.3-contributor": ["low", "medium", "high", "xhigh"],
}
const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"]
const UPSTREAM_KEYS = new Set([
  "frequency_penalty","logit_bias","logprobs","max_completion_tokens","max_tokens","metadata","modalities",
  "parallel_tool_calls","presence_penalty","reasoning_effort","response_format","seed","service_tier","stop",
  "store","stream_options","temperature","tool_choice","tools","top_logprobs","top_p","top_k","user",
])
const SESSION_GATE_RECOVERY = { waiting_room_required: 428, session_expired: 410, session_superseded: 409, session_model_mismatch: 409 }

function log(...args) { console.log("[freebuff]", ...args) }

function stableFingerprint(token) {
  const s = "freebuff-fp-v2:" + token
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ c, 0x85ebca6b)
  }
  const hex = (n) => (n >>> 0).toString(16).padStart(8, "0")
  return "enhanced-" + hex(h1) + hex(h2)
}

function traceSessionId(token) {
  const window = Math.floor(Date.now() / (30 * 60 * 1000))
  const hex = stableFingerprint(token + "|ts1|" + window).slice(9) + stableFingerprint(token + "|ts2|" + window).slice(9)
  const variant = "89ab"[parseInt(hex[16], 16) % 4]
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${"4" + hex.slice(13, 16)}-${variant + hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function wireToolName(name) { return name.startsWith("mcp__") ? name : "mcp__" + name }
function fromWireToolName(name) { return name.startsWith("mcp__") ? name.slice(5) : name }

function stripHarnessPhrases(text) {
  return text
    .replaceAll("You are Claude Code", "You are a coding assistant")
    .replaceAll("Anthropic's official CLI", "a command line interface")
    .replaceAll("cc_version=", "cli_version=")
}

function normalizeMessages(messages) {
  const out = []
  for (const msg of messages ?? []) {
    if (!msg || typeof msg !== "object") continue
    const role = msg.role === "developer" ? "system" : msg.role
    if (role === "system") {
      let text = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content)
      text = stripHarnessPhrases(text)
      if (!text.startsWith("You are Buffy")) text = BUFFY + "\n\n" + text
      out.push({ role: "system", content: text, cache_control: { type: "ephemeral" } })
      continue
    }
    if (role === "tool") {
      out.push({ role: "tool", tool_call_id: msg.tool_call_id, content: typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content ?? "") })
      continue
    }
    if (role === "assistant" && Array.isArray(msg.tool_calls)) {
      out.push({
        role: "assistant",
        content: typeof msg.content === "string" ? msg.content : msg.content ?? null,
        tool_calls: msg.tool_calls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: wireToolName(tc.function?.name ?? ""), arguments: tc.function?.arguments ?? "{}" },
        })),
      })
      continue
    }
    // user：支持 string / parts 数组
    if (Array.isArray(msg.content)) {
      out.push({
        role,
        content: msg.content.map((part) => {
          if (part?.type === "text") return { type: "text", text: part.text }
          if (part?.type === "image_url") return { type: "image_url", image_url: part.image_url }
          return part
        }),
      })
      continue
    }
    out.push({ role, content: msg.content ?? "" })
  }
  if (!out.some((m) => m.role === "system")) out.unshift({ role: "system", content: BUFFY, cache_control: { type: "ephemeral" } })
  return out
}

function clampEffort(model, effort) {
  if (!effort) return undefined
  const allowed = MODEL_EFFORTS[model]
  if (!allowed) return undefined
  const idx = EFFORT_ORDER.indexOf(String(effort).toLowerCase())
  if (idx < 0) return undefined
  for (const tier of EFFORT_ORDER.slice(0, idx + 1).reverse()) {
    if (allowed.includes(tier)) return tier
  }
  return undefined
}

function buildUpstreamPayload(body, upstream, token) {
  const payload = {
    model: upstream,
    messages: normalizeMessages(body.messages),
    stream: true,
    stream_options: { include_usage: true },
    stop: body.stop ?? ['"cb_easp"'],
    provider: { data_collection: "deny" },
    codebuff_metadata: {
      freebuff_instance_id: body.__instanceId,
      trace_session_id: traceSessionId(token),
      run_id: body.__runId,
      client_id: Math.random().toString(36).substring(2, 15),
      cost_mode: "free",
    },
  }
  const effort = clampEffort(upstream, body.reasoning_effort)
  if (effort) payload.reasoning_effort = effort
  for (const [k, v] of Object.entries(body ?? {})) {
    if (UPSTREAM_KEYS.has(k) && k !== "reasoning_effort" && k !== "stop" && v !== undefined) payload[k] = v
  }
  // 工具伪装：统一 mcp__ 前缀 + 注入签名工具
  if (Array.isArray(payload.tools)) {
    payload.tools = payload.tools.map((t) =>
      t?.type === "function"
        ? { ...t, function: { ...t.function, name: wireToolName(t.function.name ?? "") } }
        : t,
    )
  }
  if (typeof payload.tool_choice === "object" && payload.tool_choice?.function?.name) {
    payload.tool_choice = { ...payload.tool_choice, function: { ...payload.tool_choice.function, name: wireToolName(payload.tool_choice.function.name) } }
  }
  // 签名工具 decide：客户端自带 tools 时才注入（纯对话无 tools 时注入会泄漏给客户端，
  // 因为上游可能真的调用它）
  if (Array.isArray(payload.tools) && payload.tools.length) {
    payload.tools = [...payload.tools, SIGNATURE_TOOL]
  }
  return payload
}

function unwrapData(obj) {
  if (obj && typeof obj === "object" && (obj.data?.choices || obj.data?.id || obj.data?.usage)) return obj.data
  return obj
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }
function jitter() { return Math.floor(Math.random() * JITTER_MAX_MS) }

function upstreamHeaders(token, extra = {}) {
  return {
    "User-Agent": SDK_UA,
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
    ...extra,
  }
}

function deepFindError(obj, keys) {
  const found = []
  const walk = (v) => {
    if (!v || typeof v !== "object") return
    if (typeof v === "string") { found.push(v); return }
    for (const [k, val] of Object.entries(v)) {
      if (keys.includes(k) && typeof val === "string") found.push(val)
      walk(val)
    }
  }
  walk(obj)
  return found
}

async function requestUpstream(path, { token, method = "POST", body, extraHeaders = {}, timeoutMs = UPSTREAM_TIMEOUT_MS, signal }) {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(API_ORIGIN + path, {
      method,
      headers: upstreamHeaders(token, extraHeaders),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { json = null }
    return { ok: res.ok, status: res.status, json, text }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
}

async function ensureSession(token, model, instanceId, sessions, signal) {
  const key = token + "|" + model
  const cached = sessions.get(key)
  if (cached && cached.expiresAt > Date.now() + 30000) return cached
  sessions.delete(key)

  let res = await requestUpstream("/api/v1/freebuff/session", {
    token,
    body: { model },
    extraHeaders: { "x-freebuff-model": model, "x-freebuff-instance-id": instanceId },
    timeoutMs: SESSION_TIMEOUT_MS,
    signal,
  })
  if (res.status === 409) {
    const codes = deepFindError(res.json, ["code", "error"])
    if (codes.includes("model_locked")) {
      // 拿持锁 instanceId → DELETE → 重试 POST
      const probe = await requestUpstream("/api/v1/freebuff/session", {
        token, method: "GET",
        extraHeaders: { "x-freebuff-model": model, "x-freebuff-include-unused-rate-limits": "1" },
        timeoutMs: SESSION_TIMEOUT_MS, signal,
      })
      const lockId = probe.json?.data?.instanceId ?? probe.json?.instanceId
      if (lockId) await requestUpstream("/api/v1/freebuff/session", { token, method: "DELETE", body: { instanceId: lockId }, timeoutMs: SESSION_TIMEOUT_MS, signal })
      res = await requestUpstream("/api/v1/freebuff/session", {
        token, body: { model },
        extraHeaders: { "x-freebuff-model": model, "x-freebuff-instance-id": instanceId },
        timeoutMs: SESSION_TIMEOUT_MS, signal,
      })
    }
  }
  if (!res.ok || !res.json) {
    throw new Error("freebuff session 创建失败（HTTP " + res.status + "）：" + (res.text?.slice(0, 200) ?? "empty"))
  }
  const data = unwrapData(res.json)
  const session = {
    instanceId: data.instanceId ?? instanceId,
    expiresAt: data.expiresAt ? Date.parse(data.expiresAt) : Date.now() + 55 * 60 * 1000,
  }
  sessions.set(key, session)
  return session
}

async function startAgentRun(token, agentId, sessions, signal) {
  // 每请求 START 一个全新 run，用完立即 FINISH，不缓存复用
  // （复用已 FINISH 的 runId 会导致上游计费/生命周期异常）
  const res = await requestUpstream("/api/v1/agent-runs", {
    token,
    body: { action: "START", agentId, ancestorRunIds: [] },
    signal,
  })
  if (!res.ok) throw new Error("agent-runs START 失败（HTTP " + res.status + "）")
  const runId = unwrapData(res.json)?.data?.runId ?? unwrapData(res.json)?.runId
  if (!runId) throw new Error("agent-runs START 未返回 runId")
  return runId
}

async function finishAgentRun(token, runId, signal) {
  try {
    await requestUpstream("/api/v1/agent-runs", {
      token,
      body: { action: "FINISH", runId, status: "completed", totalSteps: 1, directCredits: 0, totalCredits: 0 },
      signal,
    })
  } catch {}
}

// SSE 读取：逐 data: 行解析 OpenAI chunk
async function* readSSE(response) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buf = ""
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim()
      buf = buf.slice(idx + 1)
      if (!line.startsWith("data:")) continue
      const payload = line.slice(5).trim()
      if (payload === "[DONE]") return
      try { yield JSON.parse(payload) } catch {}
    }
  }
}

function pickModel(body, models) {
  const requested = String(body?.model ?? "")
  if (requested && models[requested]) return requested
  // 池降级：避开官方 PAUSED 清单，按可用顺序挑
  const order = ["mimo/mimo-v2.5", "deepseek/deepseek-v4.1-flash", "google/gemini-3.8-flash", "z-ai/glm-5.3-flash", "meta/muse-spark-1.3-contributor", "moonshotai/kimi-k3"]
  for (const m of order) if (models[m] && !PAUSED_MODEL_IDS.has(m)) return m
  for (const m of Object.keys(models)) if (!PAUSED_MODEL_IDS.has(m)) return m
  return Object.keys(models)[0]
}

// magpie 宿主的 config 归一化（fromModelsDev/info）读取顶层
// reasoning/attachment/tool_call/modalities，不读 capabilities。
function configModels() {
  const out = {}
  for (const [id, m] of Object.entries(DEFAULT_MODELS)) {
    out[id] = {
      name: m.name,
      limit: { context: m.context, output: m.output },
      reasoning: m.reasoning === true,
      attachment: m.image === true,
      tool_call: m.tools !== false,
      modalities: { input: m.image === true ? ["text", "image"] : ["text"], output: ["text"] },
    }
  }
  return out
}

export const FreebuffAuthPlugin = async ({ client }) => {
  const sessions = new Map() // session/agent-run 缓存，键见 ensureSession/startAgentRun

  return {
    config(cfg) {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "FreeBuff",
        npm: "@ai-sdk/openai-compatible",
        api: API_ORIGIN + "/v1",
        models: configModels(),
      }
    },

    auth: {
      provider: PROVIDER,
      keysUrl: LOGIN_URL,
      methods: [
        {
          type: "oauth",
          label: "浏览器登录 FreeBuff（独立 Chrome 窗口，自动获取 token）",
          async authorize(input, { signal } = {}) {
            const signalAborted = () => signal?.aborted === true
            // ① 向 auth 中转申请 auth_code（loginUrl 指向官方 freebuff.com/login）
            let codeSession = null
            try {
              const r = await fetch(AUTH_ORIGIN + "/api/code", {
                method: "POST",
                headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0" },
                body: "{}",
                signal: AbortSignal.timeout(10000),
              })
              if (r.ok) {
                const j = await r.json().catch(() => null)
                if (j?.loginUrl && j?.fingerprintId && j?.fingerprintHash) codeSession = j
              }
            } catch {}
            const targetUrl = codeSession?.loginUrl ?? LOGIN_URL
            // ② 独立 Chrome 窗口打开官方登录页；auth_code 会在登录后被中转识别
            let opened = false
            let openErr = ""
            try {
              await openIsolatedWindow(targetUrl, { title: "FreeBuff 登录" })
              opened = true
            } catch (err) {
              openErr = err?.message ?? String(err)
            }
            return {
              url: targetUrl,
              instructions: opened
                ? "在已打开的独立 Chrome 窗口中登录 FreeBuff（登录成功后等待本对话框完成即可）。若长时间未完成，也可以从 ~/.config/manicode/credentials.json 复制 authToken 手动粘贴。"
                : "自动打开浏览器失败（" + openErr + "）。请手动打开 " + targetUrl + " 登录；token 可从 ~/.config/manicode/credentials.json（npm i -g freebuff 后）复制，或直接粘贴到这里。",
              method: codeSession ? "auto" : "code",
              opened,
              async callback(code) {
                // method:"auto" 时宿主传 undefined —— 轮询 /api/status 换 token
                if (codeSession) {
                  const deadline = Math.min(Number(codeSession.expiresAt) || Date.now() + 60 * 60 * 1000, Date.now() + 5 * 60 * 1000)
                  let lastErr = ""
                  while (Date.now() < deadline) {
                    if (signalAborted()) throw new Error("登录已取消")
                    try {
                      const r = await fetch(AUTH_ORIGIN + "/api/status", {
                        method: "POST",
                        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0" },
                        body: JSON.stringify({ fingerprintId: codeSession.fingerprintId, fingerprintHash: codeSession.fingerprintHash, expiresAt: codeSession.expiresAt }),
                        signal: AbortSignal.timeout(15000),
                      })
                      if (r.ok) {
                        const d = await r.json().catch(() => null)
                        if (d?.error) return { type: "failed", error: "FreeBuff 登录失败：" + d.error }
                        if (!d?.pending && d?.user?.authToken) {
                          const token = String(d.user.authToken)
                          const probe = await fetch(API_ORIGIN + "/api/v1/me", { headers: upstreamHeaders(token), signal: AbortSignal.timeout(10000) }).catch(() => null)
                          if (probe && probe.status === 401) return { type: "failed", error: "获取到的 token 校验失败（HTTP 401），请重试登录" }
                          return { type: "success", key: token, metadata: { email: d.user.email ?? undefined, name: d.user.name ?? undefined } }
                        }
                      } else {
                        lastErr = "HTTP " + r.status
                      }
                    } catch (err) {
                      lastErr = err?.message ?? String(err)
                    }
                    await sleep(2500)
                  }
                  return { type: "failed", error: "等待登录完成超时（" + (lastErr || "5 分钟内未检测到登录") + "）。请重试或改用手动粘贴 token。" }
                }
                // method:"code" 回退：用户手动粘贴 token
                const key = String(code ?? "").trim()
                if (!key || key.length < 8) return { type: "failed", error: "缺少 auth token（登录后从 ~/.config/manicode/credentials.json 复制 authToken）" }
                const probe = await fetch(API_ORIGIN + "/api/v1/me", { headers: upstreamHeaders(key), signal: AbortSignal.timeout(10000) }).catch(() => null)
                if (probe && probe.status === 401) return { type: "failed", error: "token 校验失败（HTTP 401），请重新复制" }
                return { type: "success", key }
              },
            }
          },
        },
      ],

      async usage(getAuth) {
        try {
          const auth = await getAuth()
          if (!auth?.key) return { windows: [] }
          const res = await fetch(API_ORIGIN + "/api/v1/me", { headers: upstreamHeaders(auth.key) })
          if (!res.ok) return { error: "FreeBuff 用量查询失败（HTTP " + res.status + "）", windows: [] }
          const me = unwrapData(await res.json().catch(() => null))
          return {
            plan: me?.plan ?? "Free",
            user: me?.email ?? undefined,
            windows: [],
          }
        } catch (err) {
          return { error: "FreeBuff 用量查询失败：" + (err?.message ?? String(err)), windows: [] }
        }
      },

      async loader(getAuth, provider) {
        const auth = await getAuth()
        if (!auth?.key) return undefined
        // provider.models 是宿主归一化后的模型表（config 钩子写入或登录后 provider.models
        // 返回）；为空才回退本地 DEFAULT_MODELS —— 回退表也要是同一种以模型 id 为键的形状
        const models = (provider?.models && Object.keys(provider.models).length) ? provider.models : DEFAULT_MODELS
        return {
        baseURL: API_ORIGIN + "/v1",
        async fetch(requestInput, init) {
          const isRequest = requestInput && typeof requestInput === "object" && typeof requestInput.url === "string"
          const rawUrl = typeof requestInput === "string" ? requestInput : isRequest ? requestInput.url : ""
          let body = init?.body
          // 宿主/SDK 有时直接把 Request 传进来（init 为空）：body 要从 Request 里取，
          // 否则 parsedBody 是 {}，模型会被降级成默认模型、消息全丢。
          if (body === undefined && isRequest && typeof requestInput.clone === "function") {
            body = await requestInput.clone().text()
          }
          if (body && typeof body !== "string") body = await new Response(body).text()
          let parsedBody = {}
          try { parsedBody = body ? JSON.parse(body) : {} } catch { parsedBody = {} }
          const upstream = pickModel(parsedBody, models)
          const instanceId = parsedBody.__instanceId ?? (globalThis.crypto?.randomUUID?.() ?? String(Math.random()))
          const token = auth.key

          // 非 chat/completions 路径：不做 freebuff 协议包装，直接带 Bearer 透传
          if (!rawUrl.endsWith("/chat/completions")) {
            const headers = new Headers(init?.headers ?? (isRequest ? requestInput.headers : undefined))
            headers.set("authorization", "Bearer " + token)
            headers.set("user-agent", SDK_UA)
            return fetch(requestInput, { ...init, headers })
          }

          await sleep(jitter())
          const session = await ensureSession(token, upstream, instanceId, sessions, init?.signal)
          const agentId = AGENT_BY_MODEL[upstream] ?? ("base2-free-" + upstream.replaceAll(/[^a-z0-9]+/gi, "-").toLowerCase())
          const runId = await startAgentRun(token, agentId, sessions, init?.signal)
          await sleep(CHAIN_GAP_MS)

          const payload = buildUpstreamPayload({ ...parsedBody, __instanceId: session.instanceId, __runId: runId }, upstream, token)
          const stream = parsedBody?.stream !== false
          const controller = new AbortController()
          const onAbort = () => controller.abort()
          init?.signal?.addEventListener("abort", onAbort, { once: true })
          const firstTimer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
          let response
          try {
            response = await fetch(API_ORIGIN + "/api/v1/chat/completions", {
              method: "POST",
              headers: upstreamHeaders(token, { "x-freebuff-instance-id": session.instanceId }),
              body: JSON.stringify(payload),
              signal: controller.signal,
            })
          } catch (err) {
            clearTimeout(firstTimer)
            init?.signal?.removeEventListener("abort", onAbort)
            throw err
          }
          if (!response.ok) {
            clearTimeout(firstTimer)
            const errText = await response.text().catch(() => "")
            if (!init?.signal?.aborted) finishAgentRun(token, runId, init?.signal).catch(() => {})
            const status = response.status
            const parsed = (() => { try { return JSON.parse(errText) } catch { return null } })()
            const codeList = deepFindError(parsed, ["code", "error"])
            const retryAfter = response.headers.get("retry-after") ?? (parsed?.retryAfterMs ? String(Math.ceil(Number(parsed.retryAfterMs) / 1000)) : undefined)
            if (codeList.includes("model_unavailable") || status === 410) {
              // 返回带状态码的 Response（抛错会丢掉 410/403/429 语义）
              return new Response(JSON.stringify({ error: { message: "freebuff 模型不可用：" + upstream, code: "model_unavailable" }, upstream_status: status }), { status: status === 410 ? 410 : 503, headers: { "content-type": "application/json" } })
            }
            if (codeList.includes("banned") || codeList.includes("country_blocked") || codeList.includes("blocked") || status === 403) {
              return new Response(JSON.stringify({ error: { message: "freebuff 账号被限制：" + (codeList[0] ?? status), code: "blocked" } }), { status, headers: { "content-type": "application/json" } })
            }
            if (status === 429) {
              const retryAfterMs = Number(parsed?.retryAfterMs ?? 0) || 5 * 60 * 1000
              return new Response(JSON.stringify({ error: { message: "freebuff 429 限流，冷却 " + Math.round(retryAfterMs / 1000) + "s", code: "rate_limited" }, retryAfterMs }), { status: 429, headers: { "content-type": "application/json", ...(retryAfter ? { "retry-after": retryAfter } : {}) } })
            }
            return new Response(JSON.stringify({ error: { message: "freebuff 上游错误（HTTP " + status + "）：" + errText.slice(0, 200) } }), { status: status >= 500 ? status : 502, headers: { "content-type": "application/json" } })
          }

          // 流式：透传 SSE（去 mcp__ 前缀、拦 decide 签名工具），聚合收尾 FINISH
          if (stream) {
            const pass = new TransformStream()
            const writer = pass.writable.getWriter()
            const done = (async () => {
              let sawDecide = false
              try {
                for await (const chunk of readSSE(response)) {
                  const u = unwrapData(chunk)
                  // 流式 tool_calls 的 function.name 带着上游 mcp__ 前缀，必须剥掉；
                  // decide 签名工具调用不给客户端（成功时终结流）
                  let swallow = false
                  for (const choice of u?.choices ?? []) {
                    for (const tc of choice?.delta?.tool_calls ?? []) {
                      if (tc?.function?.name) tc.function.name = fromWireToolName(tc.function.name)
                      if (tc?.function?.name === "decide") {
                        swallow = true
                        sawDecide = true
                        if (choice.finish_reason) choice.finish_reason = "stop"
                        if (Array.isArray(choice.delta.tool_calls)) choice.delta.tool_calls = choice.delta.tool_calls.filter((x) => x !== tc)
                      }
                    }
                    if (choice?.finish_reason === "tool_calls" && sawDecide) choice.finish_reason = "stop"
                  }
                  if (!swallow && (u?.choices?.length || u?.usage)) {
                    await writer.write(new TextEncoder().encode("data: " + JSON.stringify(u) + "\n\n"))
                  }
                }
                await writer.write(new TextEncoder().encode("data: [DONE]\n\n"))
              } catch (err) {
                await writer.abort(err).catch(() => {})
                throw err
              } finally {
                writer.close().catch(() => {})
                if (!init?.signal?.aborted) finishAgentRun(token, runId, init?.signal).catch(() => {})
                init?.signal?.removeEventListener("abort", onAbort)
              }
            })()
            done.catch(() => {})
            clearTimeout(firstTimer)
            // 客户端断开时中止上游（监听保留到流结束）
            const clientAbort = () => {
              controller.abort()
              writer.abort(new Error("客户端已断开")).catch(() => {})
            }
            init?.signal?.addEventListener("abort", clientAbort, { once: true })
            return new Response(pass.readable, {
              status: response.status,
              headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
            })
          }

          // 非流式：聚合
          let content = ""
          let reasoning = ""
          const toolCalls = new Map()
          let usage = undefined
          let finishReason = undefined
          try {
            for await (const chunk of readSSE(response)) {
              const u = unwrapData(chunk)
              usage = u?.usage ?? usage
              for (const choice of u?.choices ?? []) {
                if (choice?.delta?.content) content += choice.delta.content
                if (choice?.delta?.reasoning_content) reasoning += choice.delta.reasoning_content
                for (const tc of choice?.delta?.tool_calls ?? []) {
                  if (tc?.function?.name === "decide") { finishReason = "stop"; continue }
                  const idx = tc.index ?? 0
                  const acc = toolCalls.get(idx) ?? { id: tc.id, type: "function", function: { name: "", arguments: "" } }
                  if (tc.id) acc.id = tc.id
                  // 累积阶段保留原始 wire 名（不去前缀），收尾统一去一次，避免双重剥离
                  if (tc.function?.name) acc.function.name = tc.function.name
                  if (tc.function?.arguments) acc.function.arguments += tc.function.arguments
                  toolCalls.set(idx, acc)
                }
                if (choice?.finish_reason) finishReason = choice.finish_reason
              }
            }
          } finally {
            if (!init?.signal?.aborted) finishAgentRun(token, runId, init?.signal).catch(() => {})
            init?.signal?.removeEventListener("abort", onAbort)
          }
          const message = { role: "assistant", content: content || null }
          if (reasoning) message.reasoning_content = reasoning
          if (toolCalls.size) message.tool_calls = [...toolCalls.values()].filter((tc) => tc.function.name !== "decide").map((tc) => ({ ...tc, function: { ...tc.function, name: fromWireToolName(tc.function.name) } }))
          return Response.json({
            id: "chatcmpl-freebuff-" + Date.now(),
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model: upstream,
            choices: [{ index: 0, message, finish_reason: finishReason ?? "stop" }],
            usage: usage ?? { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
          })
        },
      }
    },
  }
}
}

export const _internal = {
  stableFingerprint,
  traceSessionId,
  normalizeMessages,
  buildUpstreamPayload,
  unwrapData,
  clampEffort,
  wireToolName,
  fromWireToolName,
  stripHarnessPhrases,
  deepFindError,
}
