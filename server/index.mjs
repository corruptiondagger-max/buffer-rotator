#!/usr/bin/env node
// Buffer Rotator: a dependency-free MCP server (stdio) that holds one API key
// per Buffer account and posts videos round-robin across those accounts.
// Requires Node 18+ (uses built-in fetch).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const API = "https://api.buffer.com";
const UPLOADS = "https://uploads.buffer.com";
const CONFIG_DIR = process.env.BUFFER_ROTATOR_DIR || path.join(os.homedir(), ".buffer-rotator");
const CONFIG_FILE = path.join(CONFIG_DIR, "accounts.json");
const STATE_FILE = path.join(CONFIG_DIR, "state.json");
const LOG_FILE = path.join(CONFIG_DIR, "post-log.jsonl");

const VIDEO_SERVICES = ["tiktok", "instagram", "youtube", "facebook", "twitter", "threads", "bluesky", "linkedin", "mastodon"];

// ---------- config + state ----------

const EXAMPLE_CONFIG = {
  accounts: [
    { label: "Account 1", apiKey: "PASTE_BUFFER_API_KEY_HERE", service: "tiktok" },
    { label: "Account 2", apiKey: "PASTE_BUFFER_API_KEY_HERE", service: "tiktok" }
  ]
};

function ensureDir() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

function loadConfig() {
  ensureDir();
  if (!fs.existsSync(CONFIG_FILE)) {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(EXAMPLE_CONFIG, null, 2), { mode: 0o600 });
    throw new Error(
      `No accounts set up yet. A template was created at ${CONFIG_FILE}. ` +
      `Add one entry per Buffer login with its API key (Buffer > Settings > API), then try again.`
    );
  }
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
  } catch (e) {
    throw new Error(`Could not read ${CONFIG_FILE}: ${e.message}`);
  }
  const accounts = (cfg.accounts || [])
    .map((a, i) => ({ ...a, label: a.label || `Account ${i + 1}`, apiKey: a.apiKey || (a.apiKeyEnv ? process.env[a.apiKeyEnv] : undefined) }))
    .filter(a => a.enabled !== false);
  const usable = accounts.filter(a => a.apiKey && !a.apiKey.startsWith("PASTE_"));
  if (usable.length === 0) {
    throw new Error(`No usable API keys in ${CONFIG_FILE}. Replace the PASTE_BUFFER_API_KEY_HERE placeholders with real keys.`);
  }
  return usable;
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return { nextIndex: 0, history: [] }; }
}

function saveState(state) {
  ensureDir();
  state.history = (state.history || []).slice(-200);
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function logPost(entry) {
  ensureDir();
  fs.appendFileSync(LOG_FILE, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}

// ---------- Buffer API ----------

async function gql(apiKey, query, variables = {}) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, variables })
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`Buffer API returned HTTP ${res.status}: ${text.slice(0, 300)}`); }
  if (json.errors?.length) throw new Error(json.errors.map(e => e.message).join("; "));
  if (!res.ok) throw new Error(`Buffer API HTTP ${res.status}`);
  return json.data;
}

const accountCache = new Map();

async function describeAccount(acct) {
  if (accountCache.has(acct.apiKey)) return accountCache.get(acct.apiKey);
  const data = await gql(acct.apiKey, `query { account { id email name timezone organizations { id name } } }`);
  const orgs = data.account.organizations || [];
  const org = acct.organizationId ? orgs.find(o => o.id === acct.organizationId) : orgs[0];
  if (!org) throw new Error(`${acct.label}: no Buffer organization found for this key.`);
  const ch = await gql(
    acct.apiKey,
    `query($input: ChannelsInput!) { channels(input: $input) { id name displayName service type isDisconnected isLocked isQueuePaused } }`,
    { input: { organizationId: org.id } }
  );
  const info = { email: data.account.email, timezone: data.account.timezone, organization: org, channels: ch.channels || [] };
  accountCache.set(acct.apiKey, info);
  return info;
}

function pickChannel(acct, info, serviceOverride) {
  const live = info.channels.filter(c => !c.isDisconnected && !c.isLocked);
  if (acct.channelId) {
    const c = live.find(c => c.id === acct.channelId);
    if (!c) throw new Error(`${acct.label}: channel ${acct.channelId} not found or disconnected.`);
    return c;
  }
  const service = (serviceOverride || acct.service || "").toLowerCase();
  const pool = service ? live.filter(c => c.service === service) : live.filter(c => VIDEO_SERVICES.includes(c.service));
  if (pool.length === 0) throw new Error(`${acct.label}: no connected ${service || "video-capable"} channel.`);
  return pool[0];
}

function b64(s) { return Buffer.from(String(s)).toString("base64"); }

function extractAssetId(json, headers) {
  const id = json?.id || json?.asset?.id || json?.data?.id || json?.data?.asset?.id;
  if (id) return id;
  const loc = headers?.get?.("location");
  if (loc) return loc.split("/").filter(Boolean).pop();
  return null;
}

async function uploadVideo(acct, orgId, { videoUrl, filePath }) {
  if (videoUrl) {
    const name = decodeURIComponent(new URL(videoUrl).pathname.split("/").pop() || "video.mp4") || "video.mp4";
    const res = await fetch(`${UPLOADS}/uploads/url`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${acct.apiKey}` },
      body: JSON.stringify({ url: videoUrl, metadata: { name, organizationId: orgId } })
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    if (res.status !== 200 && res.status !== 201 && res.status !== 202) {
      throw new Error(`Upload from link failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    }
    const id = extractAssetId(json, res.headers);
    if (!id) throw new Error(`Upload succeeded but no asset id was returned: ${text.slice(0, 300)}`);
    return { id, status: json.status || (res.status === 202 ? "processing" : "ready") };
  }
  if (filePath) {
    const abs = filePath.replace(/^~(?=$|\/)/, os.homedir());
    const stat = fs.statSync(abs);
    if (stat.size > 100 * 1024 * 1024) throw new Error("Local files over 100 MB aren't supported here; host the file and use a direct link instead.");
    const body = fs.readFileSync(abs);
    const res = await fetch(`${UPLOADS}/uploads`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${acct.apiKey}`,
        "Tus-Resumable": "1.0.0",
        "Content-Type": "application/offset+octet-stream",
        "Upload-Length": String(stat.size),
        "Upload-Metadata": `filename ${b64(path.basename(abs))},organizationId ${b64(orgId)}`
      },
      body
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) throw new Error(`File upload failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    const id = extractAssetId(json, res.headers);
    if (!id) throw new Error(`Upload finished but no asset id was returned: ${text.slice(0, 300)}`);
    return { id, status: json.status || "ready" };
  }
  throw new Error("Give either videoUrl (a direct public link) or filePath.");
}

function buildMetadata(service, { title, youtubeCategoryId }) {
  switch (service) {
    case "tiktok": return title ? { tiktok: { title } } : undefined;
    case "instagram": return { instagram: { type: "reel", shouldShareToFeed: true } };
    case "facebook": return { facebook: { type: "reel" } };
    case "youtube": return { youtube: { type: "short", title: title || "New video", categoryId: youtubeCategoryId || "22" } };
    default: return undefined;
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function createPostWithRetry(acct, input) {
  const q = `mutation($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess { post { id status dueAt } }
      ... on MutationError { message }
    }
  }`;
  let wait = 5000;
  const deadline = Date.now() + 5 * 60 * 1000;
  for (;;) {
    const data = await gql(acct.apiKey, q, { input });
    const r = data.createPost;
    if (r?.post) return r.post;
    const msg = r?.message || "Unknown error from Buffer";
    // Asset may still be processing after a URL upload: back off and retry.
    if (/processing|not ready|still uploading|pending/i.test(msg) && Date.now() < deadline) {
      await sleep(wait);
      wait = Math.min(wait * 2, 60000);
      continue;
    }
    throw new Error(msg);
  }
}

// ---------- tools ----------

async function toolListAccounts() {
  const accounts = loadConfig();
  const state = loadState();
  const out = [];
  for (let i = 0; i < accounts.length; i++) {
    const a = accounts[i];
    try {
      const info = await describeAccount(a);
      let chosen = null;
      try { chosen = pickChannel(a, info); } catch (e) { chosen = { error: e.message }; }
      out.push({
        position: i + 1, label: a.label, email: info.email, organization: info.organization.name,
        channels: info.channels.map(c => ({ id: c.id, name: c.displayName || c.name, service: c.service, disconnected: c.isDisconnected, locked: c.isLocked, queuePaused: c.isQueuePaused })),
        postsTo: chosen.error ? chosen.error : `${chosen.displayName || chosen.name} (${chosen.service})`
      });
    } catch (e) {
      out.push({ position: i + 1, label: a.label, error: e.message });
    }
  }
  const next = accounts[(state.nextIndex || 0) % accounts.length];
  return { configFile: CONFIG_FILE, nextInRotation: next.label, accounts: out };
}

async function toolPreviewRotation({ count = 1 }) {
  const accounts = loadConfig();
  const state = loadState();
  const start = (state.nextIndex || 0) % accounts.length;
  return {
    plan: Array.from({ length: count }, (_, i) => ({ video: i + 1, account: accounts[(start + i) % accounts.length].label }))
  };
}

async function toolPostVideo(args) {
  const accounts = loadConfig();
  const state = loadState();
  const n = accounts.length;
  const start = (state.nextIndex || 0) % n;
  const tryOrder = args.account
    ? [accounts.findIndex(a => a.label.toLowerCase() === String(args.account).toLowerCase())]
    : Array.from({ length: args.skipFailedAccounts === false ? 1 : n }, (_, i) => (start + i) % n);
  if (tryOrder[0] < 0) throw new Error(`No account labelled "${args.account}".`);

  const failures = [];
  for (const idx of tryOrder) {
    const acct = accounts[idx];
    try {
      const info = await describeAccount(acct);
      const channel = pickChannel(acct, info, args.service);
      if (args.dryRun) {
        return { dryRun: true, account: acct.label, channel: `${channel.displayName || channel.name} (${channel.service})`, caption: args.caption || "" };
      }
      const asset = await uploadVideo(acct, info.organization.id, args);
      const input = {
        channelId: channel.id,
        text: args.caption || "",
        schedulingType: "automatic",
        mode: args.mode || "addToQueue",
        assets: [{ video: { id: asset.id } }]
      };
      if (args.mode === "customScheduled") {
        if (!args.dueAt) throw new Error("dueAt is required when mode is customScheduled.");
        input.dueAt = args.dueAt;
      }
      const metadata = buildMetadata(channel.service, args);
      if (metadata) input.metadata = metadata;
      const post = await createPostWithRetry(acct, input);

      // Advance rotation only after a successful post (and only when rotating, not when an account was forced).
      if (!args.account) state.nextIndex = (idx + 1) % n;
      state.history = [...(state.history || []), { at: new Date().toISOString(), account: acct.label, postId: post.id, ref: args.videoUrl || args.filePath }];
      saveState(state);
      logPost({ ok: true, account: acct.label, channel: channel.id, postId: post.id, ref: args.videoUrl || args.filePath });
      return {
        ok: true, account: acct.label, channel: `${channel.displayName || channel.name} (${channel.service})`,
        postId: post.id, status: post.status, dueAt: post.dueAt,
        skipped: failures, nextInRotation: accounts[state.nextIndex % n].label
      };
    } catch (e) {
      failures.push({ account: acct.label, error: e.message });
      logPost({ ok: false, account: acct.label, error: e.message, ref: args.videoUrl || args.filePath });
    }
  }
  return { ok: false, error: "Every account that was tried failed.", failures };
}

async function toolSetNext({ account }) {
  const accounts = loadConfig();
  const idx = accounts.findIndex(a => a.label.toLowerCase() === String(account).toLowerCase());
  if (idx < 0) throw new Error(`No account labelled "${account}". Labels: ${accounts.map(a => a.label).join(", ")}`);
  const state = loadState();
  state.nextIndex = idx;
  saveState(state);
  return { nextInRotation: accounts[idx].label };
}

async function toolHistory({ limit = 20 }) {
  const state = loadState();
  return { recent: (state.history || []).slice(-limit).reverse(), fullLog: LOG_FILE };
}

const TOOLS = [
  {
    name: "list_accounts",
    description: "List every Buffer account set up for rotation: its label, organization, connected channels, which channel it will post to, and which account is next in the rotation. Use first to check setup.",
    inputSchema: { type: "object", properties: {} },
    handler: toolListAccounts
  },
  {
    name: "preview_rotation",
    description: "Show which account each of the next N videos would go to, without posting anything.",
    inputSchema: { type: "object", properties: { count: { type: "integer", minimum: 1, maximum: 500 } } },
    handler: toolPreviewRotation
  },
  {
    name: "post_video",
    description: "Post ONE video to the next Buffer account in the rotation (round-robin), then advance the rotation. Uploads the video to that account's Buffer and adds it to the channel's queue by default. If an account fails (queue full, disconnected, bad key), it tries the next account unless skipFailedAccounts is false. This publishes to a real social account; confirm with the user before calling without dryRun.",
    inputSchema: {
      type: "object",
      properties: {
        videoUrl: { type: "string", description: "Direct, public download link to the video file (mp4/mov/m4v/avi/webm, up to 1 GB). Not a share/preview page." },
        filePath: { type: "string", description: "Alternative to videoUrl: path to a video file on this computer (up to 100 MB)." },
        caption: { type: "string", description: "Post text / caption." },
        title: { type: "string", description: "Optional title (used for TikTok and YouTube)." },
        service: { type: "string", description: "Optional: only post to channels of this service, e.g. tiktok." },
        mode: { type: "string", enum: ["addToQueue", "shareNext", "shareNow", "customScheduled"], description: "Default addToQueue." },
        dueAt: { type: "string", description: "ISO 8601 time with offset; required for customScheduled." },
        youtubeCategoryId: { type: "string" },
        account: { type: "string", description: "Optional: force a specific account label instead of rotating (rotation is not advanced)." },
        skipFailedAccounts: { type: "boolean", description: "Default true: if the next account fails, try the following one." },
        dryRun: { type: "boolean", description: "Only report which account/channel would be used." }
      }
    },
    handler: toolPostVideo
  },
  {
    name: "set_next_account",
    description: "Change which account the rotation will use next.",
    inputSchema: { type: "object", properties: { account: { type: "string" } }, required: ["account"] },
    handler: toolSetNext
  },
  {
    name: "rotation_history",
    description: "Show recent posts made through the rotation and which account each went to.",
    inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 200 } } },
    handler: toolHistory
  }
];

// ---------- minimal MCP stdio transport ----------

function send(msg) { process.stdout.write(JSON.stringify(msg) + "\n"); }

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notification
  try {
    if (method === "initialize") {
      return send({ jsonrpc: "2.0", id, result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "buffer-rotator", version: "0.1.0" }
      } });
    }
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") {
      return send({ jsonrpc: "2.0", id, result: { tools: TOOLS.map(({ handler, ...t }) => t) } });
    }
    if (method === "tools/call") {
      const tool = TOOLS.find(t => t.name === params?.name);
      if (!tool) throw new Error(`Unknown tool ${params?.name}`);
      try {
        const result = await tool.handler(params.arguments || {});
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] } });
      } catch (e) {
        return send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: e.message }] } });
      }
    }
    send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (e) {
    send({ jsonrpc: "2.0", id, error: { code: -32603, message: e.message } });
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  handle(msg);
});
