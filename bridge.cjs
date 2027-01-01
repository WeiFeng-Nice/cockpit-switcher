'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const WIN_PATH_RE = /^[a-z]:[\\/]/i;

function isSafeWinPath(p) {
  return typeof p === 'string' && WIN_PATH_RE.test(p) && !/[<>:"|?*\x00-\x1f]/.test(p.slice(2));
}

function getMiraLocations() {
  const win = process.platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const home = os.homedir();
  const root = process.env.MIRASIM_HOME && (win ? isSafeWinPath(process.env.MIRASIM_HOME) : p.isAbsolute(process.env.MIRASIM_HOME))
    ? p.normalize(process.env.MIRASIM_HOME)
    : p.join(home, '.mirasim');
  return {
    win,
    root,
    runDir: p.join(root, 'run'),
    cliExe: win ? p.join(root, 'bin', 'mirasim.exe') : p.join(root, 'bin', 'mirasim'),
    cliCmd: win ? p.join(root, 'bin', 'mirasim.cmd') : p.join(root, 'bin', 'mirasim'),
  };
}

function findMiraPort() {
  const loc = getMiraLocations();
  let files = [];
  try {
    files = fs.readdirSync(loc.runDir);
  } catch {
    return process.env.MIRASIM_HOST_PORT || '4970';
  }
  const ports = files
    .map((n) => /^local-([1-9]\d{0,4})\.token$/.exec(n)?.[1])
    .filter((n) => n && Number(n) <= 65535 && !['4950', '4939'].includes(n));
  const preferred = process.env.MIRASIM_HOST_PORT;
  if (preferred && ports.includes(preferred)) return preferred;
  if (ports.includes('4970')) return '4970';
  if (ports.length >= 1) return ports[0];
  return '4970';
}

function findCockpitCli() {
  const candidates = [];
  if (process.env.COCKPIT_CLI_PATH) candidates.push(process.env.COCKPIT_CLI_PATH);
  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.win32.join(os.homedir(), 'AppData', 'Local');
    const home = os.homedir();
    candidates.push(
      'D:\\Tools\\Cockpit-Tools\\cockpit-cli-bundled.exe',
      'C:\\Tools\\Cockpit-Tools\\cockpit-cli-bundled.exe',
      path.win32.join(localApp, 'Cockpit Tools', 'cockpit-cli-bundled.exe'),
      path.win32.join(localApp, 'Programs', 'Cockpit Tools', 'cockpit-cli-bundled.exe'),
      path.win32.join(home, '.local', 'bin', 'cockpit-cli.exe'),
      path.win32.join(home, '.cockpit-tools', 'bin', 'cockpit-cli.exe')
    );
  } else {
    const home = os.homedir();
    candidates.push(
      '/Applications/Cockpit Tools.app/Contents/MacOS/cockpit-cli-bundled',
      path.posix.join(home, '.local', 'bin', 'cockpit-cli'),
      '/usr/local/bin/cockpit-cli'
    );
  }
  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch {
      // ignore
    }
  }
  return process.platform === 'win32' ? 'cockpit-cli.exe' : 'cockpit-cli';
}

async function execJson(file, args, opts = {}) {
  const timeout = opts.timeout || 15000;
  const { stdout } = await execFileAsync(file, args, {
    windowsHide: true,
    shell: false,
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, ...(opts.env || {}) },
  });
  const text = String(stdout || '').replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  return JSON.parse(text);
}

async function runCockpit(args, timeout = 15000) {
  const cli = findCockpitCli();
  return execJson(cli, args, { timeout });
}

async function runMiraUiCli(args, timeout = 15000) {
  const loc = getMiraLocations();
  const port = findMiraPort();
  const file = fs.existsSync(loc.cliExe) ? loc.cliExe : loc.cliCmd;
  return execJson(file, ['ui-cli', '--port', String(port), ...args], {
    timeout,
    env: { MIRASIM_HOME: loc.root },
  });
}

function parseQuotaSummary(quotaRes) {
  const q = quotaRes?.quota || {};
  const models = Array.isArray(q.data?.models) ? q.data.models : [];
  const byName = new Map();
  for (const m of models) {
    if (m && typeof m.name === 'string') byName.set(m.name, m);
  }
  const pick = (name) => {
    const m = byName.get(name);
    if (!m) return null;
    const pct = typeof m.percentage === 'number' ? m.percentage : null;
    return {
      remainingPct: pct,
      resetAt: m.reset_time || null,
      exhausted: Boolean(m.summary_exhausted) || pct === 0,
    };
  };

  let g5h = pick('gemini-5h');
  let g7d = pick('gemini-weekly');
  let c5h = pick('3p-5h');
  let c7d = pick('3p-weekly');

  // Fallback to individual Gemini model entries if summary row is absent
  if (!g5h) {
    const gem = models.find((m) => /^gemini-/i.test(m?.name || '') && typeof m.percentage === 'number');
    if (gem) {
      g5h = { remainingPct: gem.percentage, resetAt: gem.reset_time || null, exhausted: gem.percentage === 0 };
    }
  }

  return {
    status: q.status || 'unavailable',
    updatedAt: typeof q.updatedAt === 'number' ? q.updatedAt * 1000 : null,
    gemini5h: g5h,
    geminiWeekly: g7d,
    claude5h: c5h,
    claudeWeekly: c7d,
  };
}

function scoreAccount(acc, preferPool = 'gemini') {
  if (preferPool === 'claude') {
    const cw = acc.quota?.claudeWeekly?.remainingPct ?? -1;
    const c5 = acc.quota?.claude5h?.remainingPct ?? -1;
    const gw = acc.quota?.geminiWeekly?.remainingPct ?? -1;
    return [cw > 0 ? 1 : 0, cw, c5, gw];
  }
  const g5 = acc.quota?.gemini5h?.remainingPct ?? -1;
  const gw = acc.quota?.geminiWeekly?.remainingPct ?? -1;
  const cw = acc.quota?.claudeWeekly?.remainingPct ?? -1;
  return [g5 > 0 ? 1 : 0, g5, gw, cw];
}

function compareScores(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function getMiraAntigravityState(fresh = false) {
  try {
    const args = ['accounts', '--agent', 'antigravity'];
    if (fresh) args.push('--fresh');
    const res = await runMiraUiCli(args, fresh ? 20000 : 12000);
    const usage = res?.defaultUsage || null;
    const windows = Array.isArray(usage?.windows) ? usage.windows : [];
    const findWin = (pool, label) =>
      windows.find((w) => (w.pool === pool || w.detail === pool) && w.label === label) || null;
    const g5 = findWin('Gemini', '5h');
    const g7 = findWin('Gemini', '7d');
    const c7 = findWin('Claude / GPT', '7d');
    return {
      ok: true,
      activeEmail: res?.defaultEmail || usage?.email || null,
      planType: usage?.planType || null,
      auto: Boolean(res?.auto),
      capturedAt: usage?.capturedAt || null,
      gemini5hRemaining: typeof g5?.remainingPercent === 'number' ? Math.round(g5.remainingPercent * 10) / 10 : null,
      gemini5hResetAt: g5?.resetAt || null,
      gemini7dRemaining: typeof g7?.remainingPercent === 'number' ? Math.round(g7.remainingPercent * 10) / 10 : null,
      gemini7dResetAt: g7?.resetAt || null,
      claude7dRemaining: typeof c7?.remainingPercent === 'number' ? Math.round(c7.remainingPercent * 10) / 10 : null,
      claude7dResetAt: c7?.resetAt || null,
    };
  } catch (err) {
    return {
      ok: false,
      activeEmail: null,
      error: err?.message || String(err),
    };
  }
}

async function collectSnapshot({ refresh = false, preferPool = 'gemini' } = {}) {
  const cliPath = findCockpitCli();
  let doctor = null;
  try {
    doctor = await runCockpit(['doctor', '--json'], 8000);
  } catch (err) {
    const mira = await getMiraAntigravityState(refresh);
    return {
      ok: false,
      cockpitConnected: false,
      cliPath,
      error: '无法连接到 Cockpit Tools，请先确认 Cockpit Tools 正在运行。',
      detail: err?.message || String(err),
      mira,
      accounts: [],
      capturedAt: Date.now(),
    };
  }

  if (!doctor?.connected) {
    const mira = await getMiraAntigravityState(refresh);
    return {
      ok: false,
      cockpitConnected: false,
      cliPath,
      error: 'Cockpit Tools 桌面端未连接，请先打开 Cockpit Tools。',
      mira,
      accounts: [],
      capturedAt: Date.now(),
    };
  }

  const [rawAccounts, mira] = await Promise.all([
    runCockpit(['account', 'list', 'antigravity', '--json'], 12000),
    getMiraAntigravityState(refresh),
  ]);

  const list = Array.isArray(rawAccounts) ? rawAccounts : [];
  const quotaPromises = list.map(async (acc) => {
    const qArgs = ['account', 'quota', 'antigravity', acc.id];
    if (refresh) qArgs.push('--refresh');
    qArgs.push('--json');
    try {
      const q = await runCockpit(qArgs, refresh ? 25000 : 12000);
      return { acc, quota: parseQuotaSummary(q) };
    } catch (err) {
      return {
        acc,
        quota: {
          status: 'failed',
          error: err?.message || String(err),
          updatedAt: null,
          gemini5h: null,
          geminiWeekly: null,
          claude5h: null,
          claudeWeekly: null,
        },
      };
    }
  });

  const enriched = await Promise.all(quotaPromises);
  const activeLower = (mira.activeEmail || '').trim().toLowerCase();

  const accounts = enriched.map(({ acc, quota }) => ({
    id: acc.id,
    email: acc.email || acc.id,
    name: acc.name || null,
    plan: acc.plan || 'Pro',
    tags: Array.isArray(acc.tags) ? acc.tags : [],
    isCurrentInMira: Boolean(activeLower && (acc.email || '').trim().toLowerCase() === activeLower),
    isRecommended: false,
    quota,
  }));

  // Rank candidates for recommendation (prefer highest available quota; prefer another account if current is low)
  const ranked = [...accounts].sort((a, b) => compareScores(scoreAccount(a, preferPool), scoreAccount(b, preferPool)));
  const bestOverall = ranked[0] || null;
  const bestAlternative = ranked.find((a) => !a.isCurrentInMira) || null;
  const currentAcc = accounts.find((a) => a.isCurrentInMira) || null;

  let recommendedId = null;
  if (bestOverall) {
    if (!bestOverall.isCurrentInMira) {
      recommendedId = bestOverall.id;
    } else if (bestAlternative) {
      const curG5 = currentAcc?.quota?.gemini5h?.remainingPct ?? 0;
      const altG5 = bestAlternative?.quota?.gemini5h?.remainingPct ?? 0;
      if (curG5 < 25 && altG5 > curG5) recommendedId = bestAlternative.id;
    }
  }
  for (const a of accounts) {
    a.isRecommended = Boolean(recommendedId && a.id === recommendedId);
  }

  // Display order: current first, then recommended, then by Gemini 5h/7d remaining desc
  accounts.sort((a, b) => {
    if (a.isCurrentInMira !== b.isCurrentInMira) return a.isCurrentInMira ? -1 : 1;
    if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
    return compareScores(scoreAccount(a, preferPool), scoreAccount(b, preferPool));
  });

  return {
    ok: true,
    cockpitConnected: true,
    cliPath,
    mira,
    accounts,
    bestAccountId: bestOverall?.id || null,
    bestAlternativeId: bestAlternative?.id || null,
    recommendedId,
    capturedAt: Date.now(),
  };
}

async function switchAccountById(accountId) {
  if (typeof accountId !== 'string' || !accountId.trim()) {
    throw new Error('缺少 accountId 参数');
  }
  const targetId = accountId.trim();
  const list = await runCockpit(['account', 'list', 'antigravity', '--json'], 12000);
  const match = Array.isArray(list) ? list.find((a) => a.id === targetId || a.email === targetId) : null;
  if (!match) {
    throw new Error(`未在 Cockpit Tools 中找到账号：${targetId}`);
  }

  const switchResult = await runCockpit(['account', 'switch', 'antigravity', match.id, '--json'], 20000);
  // Immediately refresh Mira's active Antigravity account & quota cache
  const miraAfter = await getMiraAntigravityState(true);
  const snap = await collectSnapshot({ refresh: false });

  return {
    ok: true,
    switchedAccount: {
      id: match.id,
      email: match.email,
      plan: match.plan || 'Pro',
    },
    switchResult,
    miraSynced: Boolean(
      miraAfter.ok &&
      miraAfter.activeEmail &&
      match.email &&
      miraAfter.activeEmail.trim().toLowerCase() === match.email.trim().toLowerCase()
    ),
    miraActiveEmail: miraAfter.activeEmail,
    snapshot: snap,
  };
}

async function switchBestAccount({ refresh = false, excludeCurrent = false, preferPool = 'gemini' } = {}) {
  const snap = await collectSnapshot({ refresh, preferPool });
  if (!snap.ok) return snap;
  if (!snap.accounts.length) {
    return { ok: false, error: 'Cockpit Tools 中没有可用的 Antigravity 账号。', snapshot: snap };
  }

  const pool = excludeCurrent
    ? snap.accounts.filter((a) => !a.isCurrentInMira)
    : [...snap.accounts];

  if (!pool.length) {
    return { ok: false, error: '没有其他可切换的备用账号。', snapshot: snap };
  }

  pool.sort((a, b) => compareScores(scoreAccount(a, preferPool), scoreAccount(b, preferPool)));
  const winner = pool[0];

  if (winner.isCurrentInMira) {
    const miraFresh = await getMiraAntigravityState(true);
    return {
      ok: true,
      alreadyBest: true,
      message: `当前账号 ${winner.email} 已是剩余额度最高的账号，已顺手刷新 Mira 状态。`,
      switchedAccount: { id: winner.id, email: winner.email, plan: winner.plan },
      miraSynced: true,
      miraActiveEmail: miraFresh.activeEmail,
      snapshot: await collectSnapshot({ refresh: false, preferPool }),
    };
  }

  return switchAccountById(winner.id);
}

const TOOLS = [
  {
    name: 'snapshot',
    description: '读取 Cockpit Tools 中所有 Antigravity 账号的额度以及 Mira 当前激活的 Antigravity 账号。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '是否在线拉取最新实时额度（默认 false 读缓存，更快）' },
        preferPool: { type: 'string', enum: ['gemini', 'claude'], description: '推荐排序优先额度池，默认 gemini' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'refresh_mira',
    description: '立即刷新 Mira 的 Antigravity 账号与实时额度缓存，不切号。',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'switch_account',
    description: '通过 Cockpit Tools 静默切换 Antigravity 账号，并立即同步刷新 Mira。',
    inputSchema: {
      type: 'object',
      properties: {
        accountId: { type: 'string', description: 'Cockpit Tools 中的账号 ID 或邮箱' },
      },
      required: ['accountId'],
      additionalProperties: false,
    },
  },
  {
    name: 'switch_best',
    description: '自动挑选 Cockpit Tools 中剩余额度最高的 Antigravity 账号并切换，随后立即刷新 Mira。',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: '切换前是否先在线刷新所有账号额度' },
        excludeCurrent: { type: 'boolean', description: '是否强制排除当前正在使用的账号' },
        preferPool: { type: 'string', enum: ['gemini', 'claude'], description: '按哪个额度池选最满账号，默认 gemini' },
      },
      additionalProperties: false,
    },
  },
];

async function handleToolCall(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  if (name === 'snapshot') return collectSnapshot({ refresh: Boolean(a.refresh), preferPool: a.preferPool || 'gemini' });
  if (name === 'refresh_mira') {
    const mira = await getMiraAntigravityState(true);
    return { ok: mira.ok, mira, snapshot: await collectSnapshot({ refresh: false }) };
  }
  if (name === 'switch_account') return switchAccountById(a.accountId);
  if (name === 'switch_best') {
    return switchBestAccount({
      refresh: Boolean(a.refresh),
      excludeCurrent: Boolean(a.excludeCurrent),
      preferPool: a.preferPool || 'gemini',
    });
  }
  throw new Error(`Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (msg.id == null) return;

  const reply = { jsonrpc: '2.0', id: msg.id };
  try {
    if (msg.method === 'initialize') {
      reply.result = {
        protocolVersion: msg.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'cockpit-bridge', version: '0.1.0' },
      };
    } else if (msg.method === 'ping') {
      reply.result = {};
    } else if (msg.method === 'tools/list') {
      reply.result = { tools: TOOLS };
    } else if (msg.method === 'tools/call') {
      const data = await handleToolCall(msg.params?.name, msg.params?.arguments);
      reply.result = {
        content: [{ type: 'text', text: JSON.stringify(data) }],
        structuredContent: data,
      };
    } else {
      reply.error = { code: -32601, message: `Unknown method: ${msg.method}` };
    }
  } catch (err) {
    const errPayload = { ok: false, error: err?.message || String(err) };
    if (msg.method === 'tools/call') {
      reply.result = {
        content: [{ type: 'text', text: JSON.stringify(errPayload) }],
        structuredContent: errPayload,
        isError: true,
      };
    } else {
      reply.error = { code: -32603, message: errPayload.error };
    }
  }
  process.stdout.write(JSON.stringify(reply) + '\n');
});
