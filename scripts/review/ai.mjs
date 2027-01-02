// One small interface over the AI providers the pipeline can use. The store operator picks one with
// environment variables (in CI: repository secrets/variables), nothing is hard-wired:
//
//   AI_PROVIDER   anthropic | openai          (openai = any OpenAI-compatible chat API, e.g. a Hetzner
//                                              or self-hosted endpoint; set AI_BASE_URL for those)
//   AI_API_KEY    the token                   (falls back to ANTHROPIC_API_KEY / OPENAI_API_KEY)
//   AI_MODEL      model id                    (anthropic default: claude-opus-5-5; required for openai)
//   AI_BASE_URL   API base URL                (openai default: https://api.openai.com/v1)
//
// For Anthropic there is a second way in, without a stored key: Workload Identity Federation. Set
// ANTHROPIC_FEDERATION_RULE_ID and ANTHROPIC_ORGANIZATION_ID (and, as the rule needs,
// ANTHROPIC_SERVICE_ACCOUNT_ID and ANTHROPIC_WORKSPACE_ID) and leave AI_API_KEY empty. The SDK then
// trades an identity token from ANTHROPIC_IDENTITY_TOKEN_FILE for a short-lived access token. In GitHub
// Actions (the job needs `id-token: write`) this file fetches a fresh GitHub token into that file before
// every request, since GitHub's expire after minutes and the SDK rereads the file when it refreshes.
// See docs/SUBMISSIONS.md, "AI sign-in".
//
// Without a token the AI steps are skipped and the pipeline falls back to plain checks and screenshots.
import fs from "node:fs";
import Anthropic from "@anthropic-ai/sdk";

/** The audience Anthropic's token exchange expects on an identity token. */
export const FEDERATION_AUDIENCE = "https://api.anthropic.com";

export function aiConfig(env = process.env) {
  const provider = (env.AI_PROVIDER || (env.ANTHROPIC_API_KEY ? "anthropic" : env.OPENAI_API_KEY ? "openai" : "anthropic")).toLowerCase();
  const key = env.AI_API_KEY || (provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY) || "";
  if (!["anthropic", "openai"].includes(provider)) throw new Error(`AI_PROVIDER must be anthropic or openai, not "${provider}"`);
  const model = env.AI_MODEL || (provider === "anthropic" ? "claude-opus-5-5" : "");
  if (key && !model) throw new Error("AI_MODEL is required for AI_PROVIDER=openai");
  const baseURL = env.AI_BASE_URL || (provider === "openai" ? "https://api.openai.com/v1" : undefined);
  const federation = !key && provider === "anthropic" && Boolean(env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID);
  if (federation && !env.ANTHROPIC_IDENTITY_TOKEN_FILE && !env.ANTHROPIC_IDENTITY_TOKEN) {
    throw new Error("federation needs ANTHROPIC_IDENTITY_TOKEN_FILE (or ANTHROPIC_IDENTITY_TOKEN)");
  }
  return { enabled: Boolean(key) || federation, provider, key, model, baseURL, auth: key ? "key" : federation ? "federation" : "none" };
}

/**
 * In GitHub Actions, write a fresh GitHub identity token for Anthropic into ANTHROPIC_IDENTITY_TOKEN_FILE.
 * Does nothing outside Actions or when the file is filled some other way.
 */
export async function refreshIdentityToken(env = process.env, fetchFn = fetch) {
  const file = env.ANTHROPIC_IDENTITY_TOKEN_FILE;
  if (!file || !env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) return false;
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set("audience", FEDERATION_AUDIENCE);
  const res = await fetchFn(url, { headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
  if (!res.ok) throw new Error(`GitHub identity token: HTTP ${res.status} (does the job have id-token: write?)`);
  const { value } = await res.json();
  if (!value) throw new Error("GitHub identity token: empty answer");
  fs.writeFileSync(file, value, { mode: 0o600 });
  return true;
}

/**
 * Ask the model once. `parts` is a list of {text} or {image: Buffer, mime}. Returns the reply text.
 * The reply is expected to be JSON when `json` is set; use parseJson() on it.
 */
export async function ask(cfg, { system, parts, maxTokens = 16000 }) {
  if (!cfg.enabled) throw new Error("AI is not configured");
  return cfg.provider === "anthropic" ? askAnthropic(cfg, system, parts, maxTokens) : askOpenAI(cfg, system, parts, maxTokens);
}

async function askAnthropic(cfg, system, parts, maxTokens) {
  if (cfg.auth === "federation") await refreshIdentityToken();
  // one client per run, so the access token from the exchange is reused until it needs refreshing;
  // without apiKey the SDK finds the federation variables itself
  cfg.client ||= new Anthropic({ ...(cfg.auth === "key" ? { apiKey: cfg.key } : {}), ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}) });
  const client = cfg.client;
  const content = parts.map((p) => p.image
    ? { type: "image", source: { type: "base64", media_type: p.mime || "image/jpeg", data: p.image.toString("base64") } }
    : { type: "text", text: p.text });
  const params = {
    model: cfg.model, max_tokens: maxTokens, system,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    messages: [{ role: "user", content }],
  };
  // On current models a declined request can be retried on a fallback model by the API itself.
  const fallback = /^claude-(opus-5|fable-5|sonnet-5-5)/.test(cfg.model);
  const msg = fallback
    ? await client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }).finalMessage()
    : await client.messages.stream(params).finalMessage();
  if (msg.stop_reason === "refusal") throw new Error(`the model declined (${msg.stop_details?.category || "no category"})`);
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

async function askOpenAI(cfg, system, parts, maxTokens) {
  const content = parts.map((p) => p.image
    ? { type: "image_url", image_url: { url: `data:${p.mime || "image/jpeg"};base64,${p.image.toString("base64")}` } }
    : { type: "text", text: p.text });
  const res = await fetch(`${cfg.baseURL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ model: cfg.model, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content }] }),
  });
  if (!res.ok) throw new Error(`AI API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content || "";
}

/** The first JSON object in a reply (models sometimes wrap it in prose or a code fence). */
export function parseJson(text) {
  const start = text.indexOf("{");
  if (start < 0) throw new Error("no JSON in the reply");
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error("unterminated JSON in the reply");
}
