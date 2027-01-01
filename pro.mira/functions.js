function unwrap(res) {
  if (!res) return { ok: false, error: '服务未返回数据' };
  if (res.structuredContent) return res.structuredContent;
  const txt = res.content && res.content[0] && res.content[0].text;
  if (typeof txt === 'string') {
    try { return JSON.parse(txt); } catch { return { ok: false, error: txt }; }
  }
  return res;
}

function shortAccountName(email) {
  if (!email) return '未登录';
  const at = email.indexOf('@');
  const local = at > 0 ? email.slice(0, at) : email;
  return local.length > 16 ? local.slice(0, 15) + '…' : local;
}

function formatPctBadge(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return '—';
  const rounded = Math.round(pct);
  return rounded <= 20 ? '!' + rounded + '%' : rounded + '%';
}

function buildRailStatus(snap) {
  if (!snap || !snap.cockpitConnected) {
    return { short: '离线', line: 'Cockpit Tools 未连接 · 点开查看' };
  }
  const mira = snap.mira || {};
  const current = (snap.accounts || []).find((a) => a.isCurrentInMira) || null;
  const g5 = typeof mira.gemini5hRemaining === 'number'
    ? mira.gemini5hRemaining
    : current?.quota?.gemini5h?.remainingPct;
  const g7 = typeof mira.gemini7dRemaining === 'number'
    ? mira.gemini7dRemaining
    : current?.quota?.geminiWeekly?.remainingPct;
  const email = mira.activeEmail || current?.email || '';
  const name = shortAccountName(email);
  const shortText = formatPctBadge(g5);
  const g5Str = typeof g5 === 'number' ? Math.round(g5) + '%' : '—';
  const g7Str = typeof g7 === 'number' ? Math.round(g7) + '%' : '—';
  const total = (snap.accounts || []).length;
  const line = (name + ' · Gemini 5h ' + g5Str + ' · 周 ' + g7Str + ' (' + total + '号池)').slice(0, 80);
  return { short: shortText, line };
}

async function applyRail(ctx, snap) {
  try {
    const st = buildRailStatus(snap);
    await ctx.space.status.set('board', st.short, st.line);
    return st;
  } catch {
    return null;
  }
}

export async function readSnapshot(args, ctx) {
  const res = await ctx.space.service.call('cockpit-bridge', 'snapshot', {
    refresh: Boolean(args && args.refresh),
    preferPool: (args && args.preferPool) || 'gemini',
  });
  const snap = unwrap(res);
  await applyRail(ctx, snap);
  return snap;
}

export async function refreshRail(args, ctx) {
  const res = await ctx.space.service.call('cockpit-bridge', 'snapshot', {
    refresh: Boolean(args && args.refresh),
  });
  const snap = unwrap(res);
  const st = await applyRail(ctx, snap);
  return { ok: Boolean(snap && snap.ok), status: st };
}
