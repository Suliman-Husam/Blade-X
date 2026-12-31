// ============================================================
// Blade X · Dashboard app.js
// Complete consolidated file.
// All functions listed in HTML onclick handlers are defined at
// top-level scope here. If any show "not defined", the file has
// a syntax error somewhere — check the browser Console for the
// exact line and fix it, don't just re-add the function.
// ============================================================

const $ = (id) => document.getElementById(id);
const contentArea = $('content-area');
const pageTitle = $('page-title');
const pageSubtitle = $('page-subtitle');
const statusPill = $('bot-status-pill');
const userChip = $('user-chip');
const userName = $('user-name');

let discordChannels = [];
let discordRoles = [];
let currentSection = 'overview';

// ============================================================
// Global error handlers
// ============================================================
window.addEventListener('unhandledrejection', (event) => {
  console.error('[Blade X] Unhandled rejection:', event.reason);
  showGlobalError(`خطأ غير متوقع: ${event.reason?.message || event.reason}`);
});
window.addEventListener('error', (event) => {
  console.error('[Blade X] Uncaught error:', event.error || event.message);
  showGlobalError(`خطأ: ${event.message}`);
});

function showGlobalError(msg) {
  try {
    const container = $('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast error';
    el.textContent = `❌ ${msg}`;
    el.style.cursor = 'pointer';
    el.title = 'اضغط للإغلاق';
    el.onclick = () => el.remove();
    container.appendChild(el);
    setTimeout(() => el.remove(), 10000);
  } catch { /* ignore */ }
}

// ============================================================
// HTTP with timeout
// ============================================================
async function api(path, opts = {}) {
  const controller = new AbortController();
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 15000;
  const fetchOpts = { ...opts };
  delete fetchOpts.timeoutMs;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      ...fetchOpts,
    });
    if (res.status === 401) {
      window.location.href = '/auth/login';
      throw new Error('Unauthorized');
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`انتهت مهلة الطلب: ${path} (15s)`);
    throw e;
  } finally {
    clearTimeout(timeoutId);
  }
}

function toast(msg, type = 'info') {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const icon = { success: '✅', error: '❌', info: 'ℹ️' }[type] || '';
  el.textContent = `${icon} ${msg}`;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function confirmModal(title, body) {
  return new Promise((resolve) => {
    $('modal-title').textContent = title;
    $('modal-body').textContent = body;
    $('modal-overlay').classList.remove('hidden');
    const cleanup = () => {
      $('modal-overlay').classList.add('hidden');
      $('modal-confirm').onclick = null;
      $('modal-cancel').onclick = null;
    };
    $('modal-confirm').onclick = () => { cleanup(); resolve(true); };
    $('modal-cancel').onclick = () => { cleanup(); resolve(false); };
  });
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatDate(ms) {
  if (!ms) return '—';
  return new Date(Number(ms)).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' });
}

function channelName(id) {
  if (!id) return 'غير مضبوط';
  const ch = discordChannels.find((c) => c.id === id);
  return ch ? `#${ch.name}` : id;
}

function roleName(id) {
  if (!id) return '—';
  const r = discordRoles.find((x) => x.id === id);
  return r ? r.name : id;
}

function channelSelect(id, settingKey, opts = {}) {
  const types = opts.types || null;
  let channels = discordChannels;
  if (types) channels = channels.filter((c) => types.includes(c.type));
  const options = channels.map((c) => `<option value="${c.id}" ${c.id === id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
  return `<select data-setting="${settingKey}"><option value="">— بدون —</option>${options}</select>`;
}

// ============================================================
// Loaders
// ============================================================
async function loadMe() {
  try {
    const me = await api('/api/me');
    if (userName) userName.textContent = me.username || 'Admin';
    if (userChip) {
      const avatar = userChip.querySelector('.avatar');
      if (avatar) avatar.textContent = (me.username || 'A')[0].toUpperCase();
    }
  } catch (e) { console.warn('[Blade X] /api/me failed:', e.message); }
}

async function loadDiscordData() {
  try {
    const [ch, ro] = await Promise.all([api('/api/discord/channels'), api('/api/discord/roles')]);
    discordChannels = Array.isArray(ch) ? ch : [];
    discordRoles = Array.isArray(ro) ? ro : [];
  } catch (e) {
    console.warn('[Blade X] Discord data load failed:', e.message);
    discordChannels = [];
    discordRoles = [];
  }
}

async function refreshStatus() {
  try {
    const s = await api('/api/stats');
    statusPill.classList.toggle('online', s.botOnline);
    statusPill.classList.toggle('offline', !s.botOnline);
    const label = statusPill.querySelector('span:last-child');
    if (label) label.textContent = s.botOnline ? `متصل · ${s.guildName || 'Guild'}` : 'غير متصل';
  } catch {
    statusPill.classList.add('offline');
    const label = statusPill.querySelector('span:last-child');
    if (label) label.textContent = 'خطأ في الاتصال';
  }
}

// ============================================================
// Overview
// ============================================================
async function pageOverview() {
  let s;
  try { s = await api('/api/stats'); }
  catch (e) {
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ فشل تحميل الإحصاءات</div></div>
        <div class="panel-desc">${escapeHtml(e.message)}</div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('overview')">🔄 إعادة المحاولة</button></div>
      </div>`;
    return;
  }

  const serverStats = await api('/api/server-stats').catch((e) => ({ available: false, reason: e.message }));
  const activity = s.recentActivity || [];
  const movie = s.activeMovie;

  let serverCards = '';
  if (serverStats.available) {
    const c = serverStats.counts, g = serverStats.guild, b = serverStats.bot;
    serverCards = `
      <div class="grid">
        <div class="card"><div class="label">🌐 السيرفر</div><div class="value" style="font-size:18px">${escapeHtml(g.name)}</div><div class="sub">${escapeHtml(g.id)}</div></div>
        <div class="card"><div class="label">👥 الأعضاء</div><div class="value">${c.members}</div><div class="sub">${c.humans} بشر · ${c.bots} بوت</div></div>
        <div class="card"><div class="label">🎙️ في الصوت</div><div class="value">${c.inVoice}</div></div>
        <div class="card"><div class="label">📁 القنوات</div><div class="value">${c.channels}</div><div class="sub">${c.textChannels} نصية · ${c.voiceChannels} صوتية</div></div>
        <div class="card"><div class="label">🎭 الرولات</div><div class="value">${c.roles}</div></div>
        <div class="card"><div class="label">😀 الإيموجيات</div><div class="value">${c.emojis}</div></div>
        <div class="card"><div class="label">🚀 التعزيزات</div><div class="value">${g.boosts}</div><div class="sub">Level ${g.boostTier}</div></div>
        <div class="card"><div class="label">⏱️ Uptime</div><div class="value" style="font-size:18px">${b.uptimeText}</div></div>
        <div class="card"><div class="label">📡 Ping</div><div class="value">${b.ping}ms</div></div>
      </div>`;
  } else {
    serverCards = `<div class="panel"><div class="empty">⚠️ إحصائيات السيرفر غير متاحة: ${escapeHtml(serverStats.reason || 'unknown')}</div></div>`;
  }

  contentArea.innerHTML = `
    ${serverCards}
    <div class="grid">
      <div class="card"><div class="label">👋 الترحيب</div><div class="value">${s.welcomeEnabled ? 'مفعّل' : 'معطّل'}</div><div class="sub">${channelName(s.welcomeChannel)}</div></div>
      <div class="card"><div class="label">💬 عبارات الترحيب</div><div class="value">${s.phrasesCount}</div></div>
      <div class="card"><div class="label">🎭 Self Roles</div><div class="value">${s.selfRolesCount}</div></div>
      <div class="card"><div class="label">📸 Media Show</div><div class="value">${s.mediaChannelsCount ?? 0}</div><div class="sub">قنوات</div></div>
      <div class="card"><div class="label">🎬 Movie Night</div><div class="value">${movie ? movie.ratings : '—'}</div><div class="sub">${movie ? escapeHtml(movie.movie) : 'لا توجد جلسة'}</div></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📜 آخر الأحداث</div></div>
      ${activity.length === 0 ? '<div class="empty">لا توجد أحداث.</div>' :
      `<table class="table"><thead><tr><th>الحدث</th><th>التفاصيل</th><th>الوقت</th></tr></thead><tbody>
        ${activity.slice(0, 20).map((e) => `<tr>
          <td><span class="badge info">${escapeHtml(e.event_type)}</span></td>
          <td>${escapeHtml(e.details || '—')}</td>
          <td>${formatDate(e.created_at)}</td>
        </tr>`).join('')}
      </tbody></table>`}
    </div>`;
}

// ============================================================
// Welcome
// ============================================================
async function pageWelcome() {
  const settings = await api('/api/settings');
  const phrases = await api('/api/welcome/phrases');
  let welcomeTexts = [];
  try {
    const reg = await api('/api/texts/registry');
    welcomeTexts = (reg.texts || []).filter(t => t.category === 'welcome');
  } catch (e) { console.warn('[Welcome] failed:', e); }

  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">👋 إعدادات الترحيب</div></div>
      <div class="form-grid">
        <div class="form-row">
          <label>الحالة</label>
          <label class="switch">
            <input type="checkbox" data-setting="welcome_enabled" data-type="bool" ${settings.welcome_enabled !== 'false' ? 'checked' : ''}>
            <span class="track"></span>
            <span class="label-text">تفعيل نظام الترحيب</span>
          </label>
        </div>
        <div class="form-row"><label>قناة الترحيب</label>${channelSelect(settings.welcome_channel_id, 'welcome_channel_id', { types: [0] })}</div>
      </div>
      <div class="btn-row">
        <button class="btn-primary" onclick="saveSettings(this)">💾 حفظ</button>
        <button class="btn-secondary" onclick="previewWelcome()">🖼️ معاينة الصورة</button>
      </div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">✏️ نصوص الترحيب (${welcomeTexts.length})</div></div>
      ${renderWelcomeTextsSection(welcomeTexts)}
    </div>
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">💬 عبارات الترحيب (${phrases.length})</div>
        <button class="btn-secondary" onclick="addPhrase()">➕ إضافة عبارة</button>
      </div>
      <div id="phrases-list" class="chip-list">
        ${phrases.map((p) => `<span class="chip">${escapeHtml(p.text)}<span class="x" onclick="deletePhrase(${p.id})">✕</span></span>`).join('')}
      </div>
    </div>`;
  attachSettingListeners();
  document.querySelectorAll('[data-welcome-text-key]').forEach(el => {
    el.addEventListener('input', () => { el.style.borderColor = 'var(--warning)'; });
  });
}

function renderWelcomeTextsSection(texts) {
  if (!texts || texts.length === 0) {
    return '<div class="empty">لا توجد نصوص مسجّلة في فئة welcome.</div>';
  }
  return `
    <table class="table">
      <thead><tr><th>المفتاح</th><th>الوصف</th><th>القيمة</th><th>الحالة</th><th></th></tr></thead>
      <tbody>${texts.map(t => {
        const val = t.currentValue ?? '';
        const isLong = val.includes('\n') || val.length > 80;
        return `
          <tr>
            <td><code style="font-size:11px">${escapeHtml(t.key)}</code></td>
            <td style="font-size:12px">${escapeHtml(t.description || '—')}</td>
            <td style="min-width:280px">${isLong
              ? `<textarea data-welcome-text-key="${escapeHtml(t.key)}" rows="3" style="width:100%">${escapeHtml(val)}</textarea>`
              : `<input type="text" value="${escapeHtml(val)}" data-welcome-text-key="${escapeHtml(t.key)}" style="width:100%">`}</td>
            <td>${t.isCustomized ? '<span class="badge success">مُخصَّص</span>' : '<span class="badge muted">افتراضي</span>'}</td>
            <td style="white-space:nowrap">
              <button class="btn-success" style="padding:5px 10px;font-size:12px" onclick="saveWelcomeText('${escapeHtml(t.key)}')">💾</button>
              <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="resetWelcomeText('${escapeHtml(t.key)}')">↺</button>
            </td>
          </tr>`;
      }).join('')}</tbody>
    </table>`;
}

async function saveWelcomeText(key) {
  const input = document.querySelector(`[data-welcome-text-key="${key}"]`);
  if (!input) return;
  try {
    await api('/api/texts/registry/save', { method: 'POST', body: JSON.stringify({ key, value: input.value }) });
    toast('✅ تم حفظ النص', 'success'); pageWelcome();
  } catch (e) { toast(e.message || 'فشل', 'error'); }
}

async function resetWelcomeText(key) {
  if (!(await confirmModal('تأكيد', 'إعادة هذا النص إلى القيمة الافتراضية؟'))) return;
  try {
    await api('/api/texts/registry/reset', { method: 'POST', body: JSON.stringify({ key }) });
    toast('✅ تمت الاستعادة', 'success'); pageWelcome();
  } catch (e) { toast(e.message || 'فشل', 'error'); }
}

async function addPhrase() {
  const text = prompt('النص:');
  if (!text) return;
  try {
    await api('/api/welcome/phrases', { method: 'POST', body: JSON.stringify({ text }) });
    toast('تم إضافة العبارة', 'success'); pageWelcome();
  } catch (e) { toast(e.message, 'error'); }
}

async function deletePhrase(id) {
  if (!(await confirmModal('تأكيد', 'حذف هذه العبارة؟'))) return;
  try {
    await api(`/api/welcome/phrases/${id}`, { method: 'DELETE' });
    toast('تم الحذف', 'success'); pageWelcome();
  } catch (e) { toast(e.message, 'error'); }
}

async function previewWelcome() {
  const w = window.open('', '_blank');
  w.document.write('<p style="font-family:sans-serif;padding:20px">جارٍ التوليد...</p>');
  try {
    const res = await fetch('/api/welcome/preview', { credentials: 'include' });
    if (!res.ok) throw new Error('فشل التوليد');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    w.document.body.innerHTML = `<img src="${url}" style="max-width:100%">`;
  } catch (e) {
    w.document.body.innerHTML = `<p style="color:red;font-family:sans-serif;padding:20px">❌ ${e.message}</p>`;
  }
}

// ============================================================
// Image Editor
// ============================================================
let weState = {
  canvas: null, ctx: null, template: null, demoAvatar: null,
  demoName: 'Suli', selectedLayer: 'text',
  layers: {
    text:   { x: 839, y: 510,   size: 109, visible: true, locked: false },
    avatar: { x: 416, y: 512.5, size: 550, visible: true, locked: false },
    background: { visible: true, locked: true },
  },
  outline: { color: '#484848', strength: 40 },
  gradient: { from: '#e8e8e8', to: '#ffffff' },
  shadow: { directionDeg: -45, offsetPx: 40, blurPx: 40, opacity: 0.75, color: '#000000' },
  showUsername: true, dirty: false, drag: null,
  defaults: { text: { x: 839, y: 510, size: 109 }, avatar: { x: 416, y: 512.5, size: 550 } },
};

function weInjectStyles() {
  if (document.getElementById('we-styles')) return;
  const style = document.createElement('style');
  style.id = 'we-styles';
  style.textContent = `
    @font-face { font-family: 'RH Zak'; src: url('/assets/ArbFONTS-RH-Zak-Bold.otf') format('opentype'); font-display: swap; }
    .we-root { display: flex; flex-direction: column; gap: 16px; }
    .we-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; background: var(--bg-elev-2, #2a2a2a); border-radius: 10px; }
    .we-toolbar-status { font-size: 13px; color: #8e8e8e; display: flex; align-items: center; gap: 8px; }
    .we-toolbar-status .we-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; }
    .we-toolbar-status.dirty .we-dot { background: #f59e0b; }
    .we-toolbar-status.dirty .we-status-text { color: #f59e0b; }
    .we-toolbar-buttons { display: flex; gap: 8px; }
    .we-main { display: grid; grid-template-columns: 1fr 340px; gap: 16px; }
    @media (max-width: 1100px) { .we-main { grid-template-columns: 1fr; } }
    .we-canvas-wrapper { background: var(--bg-elev-2, #2a2a2a); border-radius: 10px; padding: 16px; display: flex; align-items: flex-start; justify-content: center; }
    .we-canvas-container { position: relative; width: 100%; max-width: 960px; background: #0f0f10; border-radius: 8px; overflow: hidden; user-select: none; }
    .we-canvas-container canvas { display: block; width: 100%; height: auto; cursor: default; }
    .we-canvas-container.layer-text canvas, .we-canvas-container.layer-avatar canvas { cursor: move; }
    .we-sidebar { display: flex; flex-direction: column; gap: 14px; }
    .we-section { background: var(--bg-elev-2, #2a2a2a); border-radius: 10px; padding: 14px; }
    .we-section-title { font-size: 14px; font-weight: 600; color: #fff; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
    .we-layer-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; margin-bottom: 4px; transition: background 0.15s, border-color 0.15s; }
    .we-layer-row:hover { background: rgba(255,255,255,0.04); }
    .we-layer-row.active { background: rgba(88,101,242,0.15); border-color: rgba(88,101,242,0.5); }
    .we-layer-row .we-layer-icon { width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-size: 14px; }
    .we-layer-row .we-layer-name { flex: 1; font-size: 13px; color: #dbdee1; }
    .we-layer-row .we-layer-btn { background: none; border: none; cursor: pointer; font-size: 14px; padding: 3px 6px; border-radius: 4px; opacity: 0.7; color: #dbdee1; }
    .we-layer-row .we-layer-btn:hover { opacity: 1; background: rgba(255,255,255,0.08); }
    .we-layer-row .we-layer-btn.hidden { opacity: 0.35; }
    .we-form-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
    .we-form-row label { flex: 1; font-size: 12px; color: #b5bac1; }
    .we-form-row input[type="number"], .we-form-row input[type="text"] { width: 80px; padding: 5px 8px; background: #1e1f22; color: #dbdee1; border: 1px solid #3a3c42; border-radius: 5px; font-size: 12px; }
    .we-form-row input[type="color"] { width: 42px; height: 26px; padding: 0; border: 1px solid #3a3c42; border-radius: 5px; cursor: pointer; }
    .we-form-row input[type="range"] { flex: 1; }
    .we-switch { position: relative; display: inline-block; width: 40px; height: 22px; flex-shrink: 0; }
    .we-switch input { opacity: 0; width: 0; height: 0; }
    .we-switch .we-slider { position: absolute; cursor: pointer; inset: 0; background: #4f545c; border-radius: 22px; transition: 0.2s; }
    .we-switch .we-slider:before { content: ""; position: absolute; height: 16px; width: 16px; left: 3px; bottom: 3px; background: white; border-radius: 50%; transition: 0.2s; }
    .we-switch input:checked + .we-slider { background: var(--accent); }
    .we-switch input:checked + .we-slider:before { transform: translateX(18px); }
    .we-empty { font-size: 12px; color: #6d6f78; text-align: center; padding: 10px; }
    .we-btn { padding: 8px 14px; border-radius: 6px; font-size: 13px; cursor: pointer; border: none; font-weight: 600; transition: 0.15s; }
    .we-btn-save { background: var(--accent); color: #fff; }
    .we-btn-save:hover { background: var(--accent-hover); }
    .we-btn-secondary { background: #4f545c; color: #fff; }
    .we-btn-secondary:hover { background: #5d6269; }
    .we-btn:disabled { opacity: 0.5; cursor: not-allowed; }
  `;
  document.head.appendChild(style);
}

async function weLoadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

async function pageImageEditor() {
  weInjectStyles();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل المحرر...</div>';
  const settings = await api('/api/settings');
  const we = weState;
  we.layers.text.x = Number(settings.welcome_name_x ?? 839);
  we.layers.text.y = Number(settings.welcome_name_y ?? 510);
  we.layers.text.size = Number(settings.welcome_name_size ?? 109);
  we.layers.avatar.x = Number(settings.welcome_avatar_x ?? 416);
  we.layers.avatar.y = Number(settings.welcome_avatar_y ?? 512.5);
  we.layers.avatar.size = Number(settings.welcome_avatar_size ?? 550);
  we.showUsername = settings.welcome_show_username !== 'false';
  we.outline.color = settings['welcome.outline.color'] || '#484848';
  we.outline.strength = Number(settings.welcome_outline_strength ?? 40);
  we.gradient.from = settings['welcome.gradient.from'] || '#e8e8e8';
  we.gradient.to = settings['welcome.gradient.to'] || '#ffffff';
  try { we.shadow = { ...we.shadow, ...JSON.parse(settings.welcome_shadow || '{}') }; } catch { /* ignore */ }
  we.dirty = false; we.selectedLayer = 'text';
  we.layers.text.visible = true; we.layers.text.locked = false;
  we.layers.avatar.visible = true; we.layers.avatar.locked = false;

  try {
    const me = await api('/api/me');
    if (me?.id && me?.avatar) we.demoAvatar = await weLoadImage(`https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png?size=256`);
    if (me?.username) we.demoName = me.username;
  } catch { /* ignore */ }
  if (!we.demoAvatar) { try { we.demoAvatar = await weLoadImage('/assets/logo.png'); } catch { /* ignore */ } }

  try { we.template = await weLoadImage('/assets/welcome.png'); }
  catch (e) {
    contentArea.innerHTML = `<div class="panel"><div class="empty">❌ فشل تحميل قالب الترحيب (assets/welcome.png)</div></div>`;
    return;
  }
  try { await document.fonts.load('bold 100px "RH Zak"'); } catch { /* ignore */ }

  contentArea.innerHTML = `
    <div class="we-root">
      <div class="we-toolbar">
        <div class="we-toolbar-status" id="we-status"><span class="we-dot"></span><span class="we-status-text">محفوظ</span></div>
        <div class="we-toolbar-buttons">
          <button class="we-btn we-btn-secondary" id="we-reset-btn">↺ إعادة ضبط الكل</button>
          <button class="we-btn we-btn-save" id="we-save-btn">💾 حفظ التغييرات</button>
        </div>
      </div>
      <div class="we-main">
        <div class="we-canvas-wrapper">
          <div class="we-canvas-container" id="we-canvas-container"><canvas id="we-canvas" width="1920" height="1080"></canvas></div>
        </div>
        <div class="we-sidebar">
          <div class="we-section"><div class="we-section-title">📚 الطبقات</div><div id="we-layers-list"></div></div>
          <div class="we-section" id="we-props-section"></div>
        </div>
      </div>
    </div>`;

  we.canvas = $('we-canvas');
  we.ctx = we.canvas.getContext('2d');
  weAttachListeners(); weDraw(); weRenderLayers(); weRenderProps();
}

function weOutlineToPixel(strength, fontSize) { return (strength / 200) * (fontSize * 0.46); }
function weHexToRgba(hex, alpha) {
  try { const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16); return `rgba(${r},${g},${b},${alpha})`; }
  catch { return `rgba(0,0,0,${alpha})`; }
}

function weDraw() {
  const { canvas, ctx, template, layers, showUsername, outline, gradient, shadow } = weState;
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (template) ctx.drawImage(template, 0, 0, canvas.width, canvas.height);
  else { ctx.fillStyle = '#1e1f22'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  if (layers.avatar.visible && weState.demoAvatar) {
    const a = layers.avatar, r = a.size / 2;
    ctx.save(); ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
    ctx.fillStyle = '#1e2024'; ctx.fillRect(a.x - r, a.y - r, r * 2, r * 2);
    ctx.drawImage(weState.demoAvatar, a.x - r, a.y - r, r * 2, r * 2); ctx.restore();
  }
  if (layers.text.visible && showUsername) {
    const t = layers.text, fontSize = t.size, nx = t.x, ny = t.y;
    ctx.save();
    ctx.font = `${fontSize}px "RH Zak", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    const rad = ((shadow.directionDeg || 0) * Math.PI) / 180;
    ctx.shadowColor = weHexToRgba(shadow.color || '#000000', shadow.opacity ?? 0.75);
    ctx.shadowBlur = shadow.blurPx ?? 40;
    ctx.shadowOffsetX = Math.cos(rad) * (shadow.offsetPx ?? 40);
    ctx.shadowOffsetY = Math.sin(rad) * (shadow.offsetPx ?? 40);
    ctx.fillStyle = '#000000'; ctx.fillText(weState.demoName, nx, ny);
    ctx.restore();
    ctx.save();
    ctx.font = `${fontSize}px "RH Zak", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    ctx.lineWidth = weOutlineToPixel(outline.strength, fontSize); ctx.lineJoin = 'round'; ctx.strokeStyle = outline.color;
    ctx.strokeText(weState.demoName, nx, ny);
    ctx.restore();
    ctx.save();
    ctx.font = `${fontSize}px "RH Zak", sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.direction = 'rtl';
    const grd = ctx.createLinearGradient(nx, ny - fontSize / 2, nx, ny + fontSize / 2);
    grd.addColorStop(0, gradient.from); grd.addColorStop(1, gradient.to);
    ctx.fillStyle = grd; ctx.fillText(weState.demoName, nx, ny);
    ctx.restore();
  }
  weDrawSelection(ctx);
}

function weDrawSelection(ctx) {
  const sel = weState.selectedLayer;
  if (sel === 'background') return;
  const layer = weState.layers[sel];
  if (!layer || !layer.visible) return;
  if (sel === 'text' && !weState.showUsername) return;
  const lw = 4;
  if (sel === 'text') {
    const fontSize = layer.size;
    ctx.save(); ctx.font = `${fontSize}px "RH Zak", sans-serif`; ctx.direction = 'rtl';
    const w = ctx.measureText(weState.demoName).width, h = fontSize;
    const x = layer.x - lw, y = layer.y - h / 2 - lw;
    ctx.restore();
    ctx.save(); ctx.strokeStyle = '#c3c3c3'; ctx.lineWidth = lw; ctx.setLineDash([12, 8]);
    ctx.strokeRect(x, y, w + lw * 2, h + lw * 2); ctx.setLineDash([]);
    weDrawHandle(ctx, x + w + lw * 2, y + h + lw * 2, '#c3c3c3'); ctx.restore();
  }
  if (sel === 'avatar') {
    const r = layer.size / 2;
    ctx.save(); ctx.strokeStyle = '#c3c3c3'; ctx.lineWidth = lw; ctx.setLineDash([12, 8]);
    ctx.beginPath(); ctx.arc(layer.x, layer.y, r + lw, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    weDrawHandle(ctx, layer.x + r, layer.y + r, '#c3c3c3'); ctx.restore();
  }
}

function weDrawHandle(ctx, x, y, color) {
  const size = 20;
  ctx.fillStyle = color; ctx.fillRect(x - size / 2, y - size / 2, size, size);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(x - size / 2, y - size / 2, size, size);
}

function weRenderLayers() {
  const container = $('we-layers-list');
  if (!container) return;
  const rows = [
    { id: 'text', icon: 'T', name: 'Text' },
    { id: 'avatar', icon: '🖼️', name: 'Avatar' },
    { id: 'background', icon: '🌄', name: 'Background' },
  ];
  container.innerHTML = rows.map(r => {
    const layer = weState.layers[r.id];
    const active = weState.selectedLayer === r.id ? 'active' : '';
    const visIcon = layer.visible ? '👁️' : '🚫';
    const lockIcon = layer.locked ? '🔒' : '🔓';
    const isBackground = r.id === 'background';
    return `
      <div class="we-layer-row ${active}" data-layer="${r.id}">
        <span class="we-layer-icon">${r.icon}</span>
        <span class="we-layer-name">${r.name}</span>
        ${!isBackground ? `<button class="we-layer-btn ${layer.visible ? '' : 'hidden'}" data-action="visibility" data-layer="${r.id}">${visIcon}</button>` : ''}
        ${!isBackground ? `<button class="we-layer-btn ${layer.locked ? '' : 'hidden'}" data-action="lock" data-layer="${r.id}">${lockIcon}</button>` : ''}
        ${!isBackground ? `<button class="we-layer-btn" data-action="reset" data-layer="${r.id}">↺</button>` : ''}
      </div>`;
  }).join('');
  container.querySelectorAll('.we-layer-row').forEach(el => {
    el.addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') return; weSelectLayer(el.dataset.layer); });
  });
  container.querySelectorAll('[data-action="visibility"]').forEach(el => {
    el.addEventListener('click', (e) => { e.stopPropagation(); weToggleVisibility(el.dataset.layer); });
  });
  container.querySelectorAll('[data-action="lock"]').forEach(el => {
    el.addEventListener('click', (e) => { e.stopPropagation(); weToggleLock(el.dataset.layer); });
  });
  container.querySelectorAll('[data-action="reset"]').forEach(el => {
    el.addEventListener('click', (e) => { e.stopPropagation(); weResetLayer(el.dataset.layer); });
  });
}

function weRenderProps() {
  const container = $('we-props-section');
  if (!container) return;
  const sel = weState.selectedLayer;
  if (sel === 'background') {
    container.innerHTML = `<div class="we-section-title">🌄 الخلفية</div><div class="we-empty">الخلفية ثابتة.</div>`;
    return;
  }
  if (sel === 'text') {
    const t = weState.layers.text;
    container.innerHTML = `
      <div class="we-section-title">✏️ إعدادات النص</div>
      <div class="we-form-row"><label>إظهار اسم العضو</label><label class="we-switch"><input type="checkbox" id="we-show-username" ${weState.showUsername ? 'checked' : ''}><span class="we-slider"></span></label></div>
      <div class="we-form-row"><label>الموضع X</label><input type="number" id="we-tx" value="${Math.round(t.x)}"></div>
      <div class="we-form-row"><label>الموضع Y</label><input type="number" id="we-ty" value="${Math.round(t.y)}"></div>
      <div class="we-form-row"><label>حجم الخط</label><input type="number" id="we-ts" value="${Math.round(t.size)}"></div>
      <div class="we-form-row"><label>لون المخطط</label><input type="color" id="we-oc" value="${weState.outline.color}"></div>
      <div class="we-form-row"><label>شدة المخطط</label><input type="range" id="we-os" value="${weState.outline.strength}" min="0" max="200"></div>
      <div class="we-form-row"><label>تدرج من</label><input type="color" id="we-gf" value="${weState.gradient.from}"></div>
      <div class="we-form-row"><label>تدرج إلى</label><input type="color" id="we-gt" value="${weState.gradient.to}"></div>`;
    weBindTextProps();
    return;
  }
  if (sel === 'avatar') {
    const a = weState.layers.avatar;
    container.innerHTML = `
      <div class="we-section-title">🖼️ إعدادات الصورة</div>
      <div class="we-form-row"><label>الموضع X</label><input type="number" id="we-ax" value="${Math.round(a.x)}"></div>
      <div class="we-form-row"><label>الموضع Y</label><input type="number" id="we-ay" value="${Math.round(a.y)}"></div>
      <div class="we-form-row"><label>الحجم</label><input type="number" id="we-as" value="${Math.round(a.size)}"></div>`;
    weBindAvatarProps();
  }
}

function weBindTextProps() {
  const su = $('we-show-username'); if (su) su.addEventListener('change', (e) => { weState.showUsername = e.target.checked; weMarkDirty(); weDraw(); });
  const tx = $('we-tx'); if (tx) tx.addEventListener('input', (e) => { weState.layers.text.x = Number(e.target.value) || 0; weMarkDirty(); weDraw(); });
  const ty = $('we-ty'); if (ty) ty.addEventListener('input', (e) => { weState.layers.text.y = Number(e.target.value) || 0; weMarkDirty(); weDraw(); });
  const ts = $('we-ts'); if (ts) ts.addEventListener('input', (e) => { weState.layers.text.size = Number(e.target.value) || 20; weMarkDirty(); weDraw(); });
  const oc = $('we-oc'); if (oc) oc.addEventListener('input', (e) => { weState.outline.color = e.target.value; weMarkDirty(); weDraw(); });
  const os = $('we-os'); if (os) os.addEventListener('input', (e) => { weState.outline.strength = Number(e.target.value) || 0; weMarkDirty(); weDraw(); });
  const gf = $('we-gf'); if (gf) gf.addEventListener('input', (e) => { weState.gradient.from = e.target.value; weMarkDirty(); weDraw(); });
  const gt = $('we-gt'); if (gt) gt.addEventListener('input', (e) => { weState.gradient.to = e.target.value; weMarkDirty(); weDraw(); });
}

function weBindAvatarProps() {
  const ax = $('we-ax'); if (ax) ax.addEventListener('input', (e) => { weState.layers.avatar.x = Number(e.target.value) || 0; weMarkDirty(); weDraw(); });
  const ay = $('we-ay'); if (ay) ay.addEventListener('input', (e) => { weState.layers.avatar.y = Number(e.target.value) || 0; weMarkDirty(); weDraw(); });
  const as = $('we-as'); if (as) as.addEventListener('input', (e) => { weState.layers.avatar.size = Number(e.target.value) || 50; weMarkDirty(); weDraw(); });
}

function weSelectLayer(name) {
  if (!['text', 'avatar', 'background'].includes(name)) return;
  weState.selectedLayer = name; weRenderLayers(); weRenderProps(); weDraw(); weUpdateCursor();
}
function weToggleVisibility(name) {
  if (name === 'background') return;
  weState.layers[name].visible = !weState.layers[name].visible; weMarkDirty(); weRenderLayers(); weDraw();
}
function weToggleLock(name) {
  if (name === 'background') return;
  weState.layers[name].locked = !weState.layers[name].locked; weMarkDirty(); weRenderLayers();
}
function weResetLayer(name) {
  if (name === 'text') {
    weState.layers.text.x = weState.defaults.text.x;
    weState.layers.text.y = weState.defaults.text.y;
    weState.layers.text.size = weState.defaults.text.size;
  } else if (name === 'avatar') {
    weState.layers.avatar.x = weState.defaults.avatar.x;
    weState.layers.avatar.y = weState.defaults.avatar.y;
    weState.layers.avatar.size = weState.defaults.avatar.size;
  }
  weMarkDirty(); weRenderProps(); weDraw();
}

function weAttachListeners() {
  const canvas = weState.canvas;
  if (!canvas) return;
  canvas.addEventListener('mousedown', weOnMouseDown);
  document.addEventListener('mousemove', weOnMouseMove);
  document.addEventListener('mouseup', weOnMouseUp);
  const saveBtn = $('we-save-btn'); if (saveBtn) saveBtn.addEventListener('click', () => weSave(saveBtn));
  const resetBtn = $('we-reset-btn'); if (resetBtn) resetBtn.addEventListener('click', () => weResetAll());
  weUpdateCursor();
}

function weGetCanvasCoords(e) {
  const canvas = weState.canvas, rect = canvas.getBoundingClientRect();
  const scale = rect.width / canvas.width;
  return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
}

function weOnMouseDown(e) {
  const { x, y } = weGetCanvasCoords(e);
  const candidates = [];
  if (weState.showUsername && weState.layers.text.visible && !weState.layers.text.locked) candidates.push('text');
  if (weState.layers.avatar.visible && !weState.layers.avatar.locked) candidates.push('avatar');
  for (const c of candidates) {
    if (c === 'text') {
      const t = weState.layers.text, fs = t.size, ctx = weState.ctx;
      ctx.save(); ctx.font = `${fs}px "RH Zak", sans-serif`; ctx.direction = 'rtl';
      const w = ctx.measureText(weState.demoName).width; ctx.restore();
      if (x >= t.x && x <= t.x + w && y >= t.y - fs / 2 && y <= t.y + fs / 2) {
        weSelectLayer('text');
        weState.drag = { layerName: 'text', mode: 'move', offsetX: x - t.x, offsetY: y - t.y };
        e.preventDefault(); return;
      }
    }
    if (c === 'avatar') {
      const a = weState.layers.avatar, r = a.size / 2;
      if ((x - a.x) ** 2 + (y - a.y) ** 2 <= r * r) {
        weSelectLayer('avatar');
        weState.drag = { layerName: 'avatar', mode: 'move', offsetX: x - a.x, offsetY: y - a.y };
        e.preventDefault(); return;
      }
    }
  }
}

function weOnMouseMove(e) {
  if (!weState.drag) return;
  const { x, y } = weGetCanvasCoords(e);
  const layer = weState.layers[weState.drag.layerName];
  if (!layer) return;
  layer.x = Math.max(0, Math.min(1920, x - weState.drag.offsetX));
  layer.y = Math.max(0, Math.min(1080, y - weState.drag.offsetY));
  weMarkDirty(); weDraw(); weUpdatePropsValues(); e.preventDefault();
}

function weOnMouseUp() { weState.drag = null; }

function weUpdatePropsValues() {
  const sel = weState.selectedLayer;
  if (sel === 'text') {
    const tx = $('we-tx'), ty = $('we-ty'), ts = $('we-ts');
    if (tx) tx.value = Math.round(weState.layers.text.x);
    if (ty) ty.value = Math.round(weState.layers.text.y);
    if (ts) ts.value = Math.round(weState.layers.text.size);
  } else if (sel === 'avatar') {
    const ax = $('we-ax'), ay = $('we-ay'), as = $('we-as');
    if (ax) ax.value = Math.round(weState.layers.avatar.x);
    if (ay) ay.value = Math.round(weState.layers.avatar.y);
    if (as) as.value = Math.round(weState.layers.avatar.size);
  }
}

function weUpdateCursor() {
  const container = $('we-canvas-container');
  if (!container) return;
  container.className = 'we-canvas-container';
  const sel = weState.selectedLayer;
  if (sel === 'text' || sel === 'avatar') container.classList.add(`layer-${sel}`);
}

function weMarkDirty() {
  weState.dirty = true;
  const s = $('we-status');
  if (s) {
    s.classList.add('dirty');
    const t = s.querySelector('.we-status-text'); if (t) t.textContent = 'تغييرات غير محفوظة';
  }
}
function weMarkSaved() {
  weState.dirty = false;
  const s = $('we-status');
  if (s) {
    s.classList.remove('dirty');
    const t = s.querySelector('.we-status-text'); if (t) t.textContent = 'محفوظ';
  }
}

async function weSave(btn) {
  btn.disabled = true; btn.textContent = '...';
  try {
    const values = {
      welcome_avatar_x: String(Math.round(weState.layers.avatar.x)),
      welcome_avatar_y: String(Math.round(weState.layers.avatar.y)),
      welcome_avatar_size: String(Math.round(weState.layers.avatar.size)),
      welcome_name_x: String(Math.round(weState.layers.text.x)),
      welcome_name_y: String(Math.round(weState.layers.text.y)),
      welcome_name_size: String(Math.round(weState.layers.text.size)),
      'welcome.outline.color': weState.outline.color,
      welcome_outline_strength: String(weState.outline.strength),
      'welcome.gradient.from': weState.gradient.from,
      'welcome.gradient.to': weState.gradient.to,
      welcome_shadow: JSON.stringify(weState.shadow),
      welcome_show_username: weState.showUsername ? 'true' : 'false',
    };
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ values }) });
    weMarkSaved(); toast('✅ تم حفظ تصميم الترحيب', 'success');
  } catch (e) { toast('❌ فشل الحفظ: ' + e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '💾 حفظ التغييرات'; }
}

async function weResetAll() {
  if (!(await confirmModal('تأكيد', 'إعادة جميع الإعدادات إلى الوضع الافتراضي؟'))) return;
  weState.layers.text = { ...weState.defaults.text, visible: true, locked: false };
  weState.layers.avatar = { ...weState.defaults.avatar, visible: true, locked: false };
  weState.showUsername = true;
  weState.outline = { color: '#484848', strength: 40 };
  weState.gradient = { from: '#e8e8e8', to: '#ffffff' };
  weState.shadow = { directionDeg: -45, offsetPx: 40, blurPx: 40, opacity: 0.75, color: '#000000' };
  weMarkDirty(); weRenderLayers(); weRenderProps(); weDraw();
}

// ============================================================
// Welcome Buttons
// ============================================================
async function pageButtons() {
  const buttons = await api('/api/welcome/buttons');
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🔘 أزرار الترحيب</div></div>
      ${buttons.map((b) => `
        <div class="panel" style="background:var(--bg-elev-2);margin-bottom:12px">
          <div class="form-grid">
            <div class="form-row"><label>النوع</label><input type="text" value="${escapeHtml(b.button_id)}" disabled></div>
            <div class="form-row"><label>Label</label><input type="text" value="${escapeHtml(b.label ?? '')}" data-btn="${b.button_id}" data-field="label"></div>
            <div class="form-row"><label>Emoji ID</label><input type="text" value="${escapeHtml(b.emoji_id || '')}" data-btn="${b.button_id}" data-field="emoji_id"></div>
            ${b.button_id !== 'welcome' ? `<div class="form-row"><label>URL</label><input type="url" value="${escapeHtml(b.url || '')}" data-btn="${b.button_id}" data-field="url"></div>` : ''}
            <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" ${b.enabled ? 'checked' : ''} data-btn="${b.button_id}" data-field="enabled" data-type="bool"><span class="track"></span><span class="label-text">${b.enabled ? 'مفعّل' : 'معطّل'}</span></label></div>
          </div>
        </div>
      `).join('')}
      <div class="btn-row"><button class="btn-primary" onclick="saveButtons(this)">💾 حفظ الكل</button></div>
    </div>`;
}

async function saveButtons(btn) {
  btn.disabled = true;
  try {
    const grouped = {};
    document.querySelectorAll('[data-btn]').forEach((el) => {
      const id = el.dataset.btn;
      if (!grouped[id]) grouped[id] = {};
      const f = el.dataset.field;
      if (el.type === 'checkbox') grouped[id][f] = el.checked ? 1 : 0;
      else grouped[id][f] = el.value;
    });
    for (const [id, data] of Object.entries(grouped)) {
      await api(`/api/welcome/buttons/${id}`, { method: 'POST', body: JSON.stringify(data) });
    }
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

// ============================================================
// Logs, Activity, Moderation
// ============================================================
const LOG_KEYS = [
  { key: 'logs_join_channel_id', label: '👋 Join Logs' },
  { key: 'logs_leave_channel_id', label: '🚪 Leave Logs' },
  { key: 'logs_voice_channel_id', label: '🎙️ Voice Logs' },
  { key: 'logs_message_channel_id', label: '💬 Message Logs' },
  { key: 'logs_channel_channel_id', label: '📁 Channel Logs' },
  { key: 'logs_role_channel_id', label: '🎭 Role Create/Delete' },
  { key: 'logs_role_added_channel_id', label: '✅ Role Added' },
  { key: 'logs_role_removed_channel_id', label: '❌ Role Removed' },
  { key: 'logs_moderation_channel_id', label: '🔨 Moderation Logs' },
  { key: 'logs_security_channel_id', label: '🛡️ Security Logs' },
  { key: 'logs_ban_channel_id', label: '🔨 Ban Logs' },
  { key: 'logs_unban_channel_id', label: '🔓 Unban Logs' },
  { key: 'logs_timeout_channel_id', label: '⏱️ Timeout Logs' },
  { key: 'logs_untimeout_channel_id', label: '🔓 Untimeout Logs' },
];

async function pageLogs() {
  const settings = await api('/api/settings');
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 قنوات اللوجز</div></div>
      <div class="form-grid">
        ${LOG_KEYS.map((l) => `<div class="form-row"><label>${l.label}</label>${channelSelect(settings[l.key], l.key, { types: [0] })}</div>`).join('')}
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveSettings(this)">💾 حفظ</button></div>
    </div>`;
  attachSettingListeners();
}

async function pageActivity() {
  const list = await api('/api/activity');
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📜 سجل الأحداث (${list.length})</div></div>
      ${list.length === 0 ? '<div class="empty">لا توجد أحداث.</div>' :
      `<table class="table">
        <thead><tr><th>النوع</th><th>المستخدم</th><th>التفاصيل</th><th>الوقت</th></tr></thead>
        <tbody>${list.map((e) => `<tr>
          <td><span class="badge info">${escapeHtml(e.event_type)}</span></td>
          <td>${e.user_id ? `<code>${e.user_id}</code>` : '—'}</td>
          <td>${escapeHtml(e.details || '—')}</td>
          <td>${formatDate(e.created_at)}</td>
        </tr>`).join('')}</tbody></table>`}
    </div>`;
}

async function pageModeration() {
  const list = await api('/api/moderation');
  const events = await api('/api/moderation/events').catch(() => []);
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🔨 سجل العقوبات (${list.length})</div></div>
      ${list.length === 0 ? '<div class="empty">لا توجد عقوبات.</div>' :
      `<table class="table">
        <thead><tr><th>الإجراء</th><th>المستهدف</th><th>المشرف</th><th>السبب</th><th>DM</th><th>الوقت</th></tr></thead>
        <tbody>${list.map((m) => `<tr>
          <td><span class="badge ${m.action.includes('ban') ? 'danger' : m.action.includes('warn') ? 'warn' : 'info'}">${escapeHtml(m.action)}</span></td>
          <td><code>${m.target_id}</code></td>
          <td>${m.moderator_id ? `<code>${m.moderator_id}</code>` : '—'}</td>
          <td>${escapeHtml(m.reason || '—')}</td>
          <td><span class="badge ${m.dm_status === 'sent' ? 'success' : 'muted'}">${m.dm_status || '—'}</span></td>
          <td>${formatDate(m.created_at)}</td>
        </tr>`).join('')}</tbody></table>`}
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 أحداث الإشراف (${events.length})</div></div>
      ${events.length === 0 ? '<div class="empty">لا توجد أحداث.</div>' :
      `<table class="table">
        <thead><tr><th>الإجراء</th><th>الهدف</th><th>المنفذ</th><th>الثقة</th><th>الوقت</th></tr></thead>
        <tbody>${events.slice(0, 40).map((e) => `<tr>
          <td><span class="badge info">${escapeHtml(e.action)}</span></td>
          <td><code>${e.target_id}</code></td>
          <td>${e.moderator_id ? `<code>${e.moderator_id}</code>` : '—'}</td>
          <td>${escapeHtml(e.actor_confidence)}</td>
          <td>${formatDate(e.created_at)}</td>
        </tr>`).join('')}</tbody></table>`}
    </div>`;
}

// ============================================================
// Anti-Spam
// ============================================================
async function pageAntiSpam() {
  const settings = await api('/api/settings');
  let cfg = { enabled: false, maxMessages: 8, intervalMs: 7000, punishment: 'timeout', timeoutMs: 600000, deleteMessages: true, maxDeleteCount: 20 };
  try { cfg = { ...cfg, ...JSON.parse(settings.antispam_config || '{}') }; } catch { /* ignore */ }
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🛡️ Anti-Spam</div></div>
      <div class="form-grid">
        <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" id="as-enabled" ${cfg.enabled ? 'checked' : ''}><span class="track"></span><span class="label-text">تفعيل</span></label></div>
        <div class="form-row"><label>الحد الأقصى للرسائل</label><input type="number" id="as-max" value="${cfg.maxMessages}"></div>
        <div class="form-row"><label>الفترة (ms)</label><input type="number" id="as-interval" value="${cfg.intervalMs}"></div>
        <div class="form-row"><label>العقوبة</label><select id="as-pun">
          <option value="none" ${cfg.punishment === 'none' ? 'selected' : ''}>None</option>
          <option value="warn" ${cfg.punishment === 'warn' ? 'selected' : ''}>Warn</option>
          <option value="timeout" ${cfg.punishment === 'timeout' ? 'selected' : ''}>Timeout</option>
          <option value="kick" ${cfg.punishment === 'kick' ? 'selected' : ''}>Kick</option>
          <option value="ban" ${cfg.punishment === 'ban' ? 'selected' : ''}>Ban</option>
        </select></div>
        <div class="form-row"><label>مدة Timeout (ms)</label><input type="number" id="as-tmo" value="${cfg.timeoutMs}"></div>
        <div class="form-row"><label>حذف الرسائل</label><label class="switch"><input type="checkbox" id="as-delete" ${cfg.deleteMessages ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg.deleteMessages ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>الحد الأقصى للحذف</label><input type="number" id="as-max-del" value="${cfg.maxDeleteCount}"></div>
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveAntiSpam(this)">💾 حفظ</button></div>
    </div>`;
}

async function saveAntiSpam(btn) {
  btn.disabled = true;
  try {
    const cfg = {
      enabled: $('as-enabled').checked,
      maxMessages: Number($('as-max').value),
      intervalMs: Number($('as-interval').value),
      punishment: $('as-pun').value,
      timeoutMs: Number($('as-tmo').value),
      maxDuplicates: 4, maxMentions: 5, checkLinks: false, checkInvites: true,
      excludedChannels: [], excludedRoles: [], sendDM: true, logChannelId: null,
      deleteMessages: $('as-delete').checked,
      maxDeleteCount: Number($('as-max-del').value),
    };
    await api('/api/settings/antispam_config', { method: 'POST', body: JSON.stringify({ value: JSON.stringify(cfg) }) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

// ============================================================
// Anti-Raid
// ============================================================
async function pageAntiRaid() {
  const settings = await api('/api/settings');
  let cfg = { enabled: false, joinThreshold: 10, intervalMs: 60000, alertOnly: true, alertChannelId: null };
  try { cfg = { ...cfg, ...JSON.parse(settings.antiraid_config || '{}') }; } catch { /* ignore */ }
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🚨 Anti-Raid</div></div>
      <div class="form-grid">
        <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" id="ar-enabled" ${cfg.enabled ? 'checked' : ''}><span class="track"></span><span class="label-text">تفعيل</span></label></div>
        <div class="form-row"><label>عدد الدخول</label><input type="number" id="ar-threshold" value="${cfg.joinThreshold}"></div>
        <div class="form-row"><label>الفترة (ms)</label><input type="number" id="ar-interval" value="${cfg.intervalMs}"></div>
        <div class="form-row"><label>قناة التنبيهات</label>${channelSelect(cfg.alertChannelId, 'ar-channel', { types: [0] })}</div>
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveAntiRaid(this)">💾 حفظ</button></div>
    </div>`;
}

async function saveAntiRaid(btn) {
  btn.disabled = true;
  try {
    const cfg = {
      enabled: $('ar-enabled').checked,
      joinThreshold: Number($('ar-threshold').value),
      intervalMs: Number($('ar-interval').value),
      alertOnly: true,
      alertChannelId: document.querySelector('[data-setting="ar-channel"]').value || null,
    };
    await api('/api/settings/antiraid_config', { method: 'POST', body: JSON.stringify({ value: JSON.stringify(cfg) }) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

// ============================================================
// Anti-Nuke + test
// ============================================================
async function pageAntiNuke() {
  const cfg = await api('/api/antinuke/config').catch(() => ({}));
  const events = await api('/api/antinuke/events').catch(() => []);
  const rules = cfg.rules || {};
  const ruleLabels = {
    channel_delete: '🗑️ حذف القنوات', channel_create: '📁 إنشاء القنوات',
    role_delete: '🗑️ حذف الرولات', role_create: '🎭 إنشاء الرولات',
    ban_add: '🔨 موجات الحظر', kick_add: '👢 موجات الطرد', webhook_delete: '🪝 حذف Webhooks',
  };

  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🛡️ Anti-Nuke</div></div>
      <div class="form-grid">
        <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" id="an-enabled" ${cfg.enabled ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg.enabled ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>وضع المراقبة (dry run)</label><label class="switch"><input type="checkbox" id="an-dryrun" ${cfg.dryRun !== false ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg.dryRun !== false ? 'لا يُنفذ عقوبات' : 'ينفذ عقوبات'}</span></label></div>
        <div class="form-row"><label>قناة السجلات</label>${channelSelect(cfg.logChannelId, 'an-log', { types: [0] })}</div>
        <div class="form-row"><label>Trusted Users</label><input type="text" id="an-users" value="${(cfg.trustedUsers || []).join(',')}"></div>
        <div class="form-row"><label>Trusted Roles</label><input type="text" id="an-roles" value="${(cfg.trustedRoles || []).join(',')}"></div>
      </div>
      <div style="margin-top:20px">
        <div class="panel-title" style="font-size:14px;margin-bottom:12px">قواعد الكشف</div>
        ${Object.keys(ruleLabels).map(key => {
          const r = rules[key] || { enabled: false, threshold: 3, windowMs: 10000, action: 'alert', severity: 'medium' };
          return `
            <div class="panel" style="background:var(--bg-elev-2); margin-bottom:10px">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <strong>${ruleLabels[key]}</strong>
                <label class="switch"><input type="checkbox" data-an-rule="${key}" data-an-field="enabled" ${r.enabled ? 'checked' : ''}><span class="track"></span><span class="label-text">${r.enabled ? 'مفعّل' : 'معطّل'}</span></label>
              </div>
              <div class="form-grid">
                <div class="form-row"><label>الحد</label><input type="number" value="${r.threshold}" data-an-rule="${key}" data-an-field="threshold"></div>
                <div class="form-row"><label>الفترة (ms)</label><input type="number" value="${r.windowMs}" data-an-rule="${key}" data-an-field="windowMs" step="1000"></div>
                <div class="form-row"><label>الإجراء</label><select data-an-rule="${key}" data-an-field="action">
                  ${['alert','none','remove_roles','kick','ban'].map(a => `<option value="${a}" ${r.action === a ? 'selected' : ''}>${a}</option>`).join('')}
                </select></div>
                <div class="form-row"><label>الخطورة</label><select data-an-rule="${key}" data-an-field="severity">
                  ${['low','medium','high','critical'].map(s => `<option value="${s}" ${r.severity === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select></div>
              </div>
            </div>`;
        }).join('')}
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveAntiNuke(this)">💾 حفظ</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🧪 اختبار Anti-Nuke</div></div>
      <div class="panel-desc" style="margin-bottom:12px">يختبر منطق الكشف الفعلي دون إنشاء/حذف موارد حقيقية.</div>
      <div class="btn-row"><button class="btn-primary" id="an-test-btn" onclick="anRunTest(this)">▶️ بدء الاختبار الآمن</button></div>
      <div id="an-test-result" style="margin-top:14px"></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📜 آخر الأحداث (${events.length})</div></div>
      ${events.length === 0 ? '<div class="empty">لا توجد أحداث.</div>' :
      `<table class="table">
        <thead><tr><th>النوع</th><th>الخطورة</th><th>المنفذ</th><th>الإجراء</th><th>الوقت</th></tr></thead>
        <tbody>${events.slice(0, 30).map(e => `<tr>
          <td>${escapeHtml(e.event_type)}</td>
          <td><span class="badge ${e.severity === 'critical' ? 'danger' : e.severity === 'high' ? 'warn' : 'info'}">${e.severity}</span></td>
          <td>${e.executor_id ? `<code>${e.executor_id}</code>` : '—'}</td>
          <td><span class="badge muted">${e.action_taken || 'logged'}</span></td>
          <td>${formatDate(e.created_at)}</td>
        </tr>`).join('')}</tbody>
      </table>`}
    </div>`;
  attachSettingListeners();
}

async function anRunTest(btn) {
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '⏳ جارٍ...';
  const resultBox = document.getElementById('an-test-result');
  if (resultBox) resultBox.innerHTML = '<div class="loader">جارٍ تنفيذ المحاكاة...</div>';
  try {
    const res = await api('/api/antinuke/test', { method: 'POST' });
    if (!res.ok) {
      if (resultBox) resultBox.innerHTML = `<div class="panel-desc" style="color:#ef4444">❌ ${escapeHtml(res.error || 'فشل')}</div>`;
      return;
    }
    const r = res.report;
    const rows = r.results.map(x => `
      <tr>
        <td>${escapeHtml(x.rule)}</td>
        <td>${x.enabled ? '✅' : '⏭️'}</td>
        <td>${x.threshold}</td>
        <td>${x.windowMs / 1000}s</td>
        <td>${x.countBefore} → ${x.countAfter}</td>
        <td>${x.wouldTrigger ? '⚡' : '—'}</td>
        <td>${x.pass ? '<span class="badge success">نجح</span>' : '<span class="badge danger">فشل</span>'}</td>
      </tr>`).join('');
    const notesHtml = r.notes.map(n => `<li>${escapeHtml(n)}</li>`).join('');
    if (resultBox) resultBox.innerHTML = `
      <div class="panel" style="background:var(--bg-elev); padding:14px; border-radius:10px">
        <div style="margin-bottom:10px">
          <strong>النتيجة:</strong>
          <span class="badge ${r.summary.failed === 0 ? 'success' : 'warn'}" style="margin-right:8px">${r.summary.passed} / ${r.summary.total} نجح</span>
          <span class="badge muted">${r.durationMs}ms</span>
        </div>
        <table class="table">
          <thead><tr><th>القاعدة</th><th>مفعّل</th><th>الحد</th><th>النافذة</th><th>العد</th><th>تنبيه</th><th>النتيجة</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div style="margin-top:12px; font-size:12px; color:var(--text-mute)">
          <strong>ملاحظات:</strong><ul style="padding-right:20px; margin:6px 0">${notesHtml}</ul>
        </div>
        ${r.errors?.length > 0 ? `<div style="margin-top:8px; color:#ef4444"><strong>أخطاء:</strong> ${r.errors.map(escapeHtml).join('، ')}</div>` : ''}
      </div>`;
    toast(`✅ اكتمل الاختبار: ${r.summary.passed}/${r.summary.total}`, 'success');
  } catch (e) {
    if (resultBox) resultBox.innerHTML = `<div class="panel-desc" style="color:#ef4444">❌ ${escapeHtml(e.message)}</div>`;
    toast('❌ ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function saveAntiNuke(btn) {
  btn.disabled = true;
  try {
    const rules = {};
    document.querySelectorAll('[data-an-rule]').forEach(el => {
      const key = el.dataset.anRule, field = el.dataset.anField;
      if (!rules[key]) rules[key] = {};
      if (el.type === 'checkbox') rules[key][field] = el.checked;
      else if (field === 'threshold' || field === 'windowMs') rules[key][field] = Number(el.value);
      else rules[key][field] = el.value;
    });
    const cfg = {
      enabled: $('an-enabled').checked,
      dryRun: $('an-dryrun').checked,
      logChannelId: document.querySelector('[data-setting="an-log"]').value || null,
      trustedUsers: $('an-users').value.split(',').map(s => s.trim()).filter(Boolean),
      trustedRoles: $('an-roles').value.split(',').map(s => s.trim()).filter(Boolean),
      rules,
    };
    await api('/api/antinuke/config', { method: 'POST', body: JSON.stringify(cfg) });
    toast('✅ تم الحفظ', 'success');
    pageAntiNuke();
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

// ============================================================
// Spam Trap
// ============================================================
async function pageSpamTrap() {
  const cfg = await api('/api/spamtrap');
  const logs = await api('/api/spamtrap/log').catch(() => []);
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🕳️ Spam Trap</div></div>
      <div class="form-grid">
        <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" id="st-enabled" ${cfg.enabled ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg.enabled ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>قناة المصيدة</label>${channelSelect(cfg.channelId, 'st-channel', { types: [0] })}</div>
        <div class="form-row"><label>قناة السجلات</label>${channelSelect(cfg.logChannelId, 'st-log', { types: [0] })}</div>
        <div class="form-row"><label>العقوبة</label><select id="st-pun">
          <option value="ban" ${cfg.punishment === 'ban' ? 'selected' : ''}>Ban</option>
          <option value="timeout" ${cfg.punishment === 'timeout' ? 'selected' : ''}>Timeout</option>
          <option value="kick" ${cfg.punishment === 'kick' ? 'selected' : ''}>Kick</option>
        </select></div>
        <div class="form-row"><label>مدة Timeout</label><select id="st-tmo">
          <option value="60000" ${cfg.timeoutMs === 60000 ? 'selected' : ''}>دقيقة</option>
          <option value="3600000" ${cfg.timeoutMs === 3600000 ? 'selected' : ''}>ساعة</option>
          <option value="86400000" ${cfg.timeoutMs === 86400000 ? 'selected' : ''}>يوم</option>
          <option value="604800000" ${cfg.timeoutMs === 604800000 ? 'selected' : ''}>أسبوع</option>
          <option value="2419200000" ${cfg.timeoutMs === 2419200000 ? 'selected' : ''}>28 يوم</option>
        </select></div>
        <div class="form-row"><label>تجاهل البوتات</label><label class="switch"><input type="checkbox" id="st-ignore-bots" ${cfg.ignoreBots ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg.ignoreBots ? 'مفعّل' : 'معطّل'}</span></label></div>
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveSpamTrap(this)">💾 حفظ</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 سجل الحوادث (${logs.length})</div></div>
      ${logs.length === 0 ? '<div class="empty">لا توجد حوادث.</div>' :
      `<table class="table">
        <thead><tr><th>المستخدم</th><th>القناة</th><th>العقوبة</th><th>النتيجة</th><th>الوقت</th></tr></thead>
        <tbody>${logs.map(l => `<tr>
          <td><code>${l.user_id}</code></td><td><code>${l.channel_id}</code></td>
          <td><span class="badge warn">${l.punishment}</span></td>
          <td><span class="badge ${l.success ? 'success' : 'danger'}">${l.success ? 'نجح' : 'فشل'}</span></td>
          <td>${formatDate(l.created_at)}</td>
        </tr>`).join('')}</tbody>
      </table>`}
    </div>`;
  attachSettingListeners();
}

async function saveSpamTrap(btn) {
  btn.disabled = true;
  try {
    const cfg = {
      enabled: $('st-enabled').checked,
      channelId: document.querySelector('[data-setting="st-channel"]').value || null,
      logChannelId: document.querySelector('[data-setting="st-log"]').value || null,
      punishment: $('st-pun').value,
      timeoutMs: Number($('st-tmo').value),
      ignoreBots: $('st-ignore-bots').checked,
    };
    await api('/api/spamtrap', { method: 'POST', body: JSON.stringify(cfg) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

// ============================================================
// Self Roles
// ============================================================
async function pageSelfRoles() {
  const roles = await api('/api/selfroles');
  const settings = await api('/api/settings');
  const roleOptions = discordRoles.map((r) => `<option value="${r.id}">${escapeHtml(r.name)}</option>`).join('');
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎭 قناة لوحة الرولات</div></div>
      <div class="form-row"><label>القناة</label>${channelSelect(settings.self_roles_channel_id, 'self_roles_channel_id', { types: [0] })}</div>
      <div class="btn-row"><button class="btn-primary" onclick="saveSettings(this)">💾 حفظ</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 الرولات (${roles.length})</div></div>
      <div class="form-grid">
        <div class="form-row"><label>الرول</label><select id="sr-role">${roleOptions}</select></div>
        <div class="form-row"><label>Label</label><input type="text" id="sr-label"></div>
        <div class="form-row"><label>Emoji ID</label><input type="text" id="sr-emoji"></div>
        <div class="form-row"><label>الوصف</label><input type="text" id="sr-desc"></div>
      </div>
      <div class="btn-row"><button class="btn-success" onclick="addSelfRole()">➕ إضافة</button></div>
      <table class="table" style="margin-top:20px">
        <thead><tr><th>الرول</th><th>Label</th><th>Emoji</th><th>الحالة</th><th></th></tr></thead>
        <tbody>${roles.map((r) => `<tr>
          <td>${escapeHtml(roleName(r.role_id))}</td>
          <td>${escapeHtml(r.label)}</td>
          <td>${r.emoji_id ? `<code>${r.emoji_id}</code>` : '—'}</td>
          <td><span class="badge ${r.enabled ? 'success' : 'muted'}">${r.enabled ? 'مفعّل' : 'معطّل'}</span></td>
          <td><button class="btn-danger" style="padding:5px 10px;font-size:12px" onclick="removeSelfRole(${r.id})">حذف</button></td>
        </tr>`).join('')}</tbody>
      </table>
    </div>`;
  attachSettingListeners();
}

async function addSelfRole() {
  const role_id = $('sr-role').value;
  const label = $('sr-label').value || roleName(role_id);
  const emoji_id = $('sr-emoji').value || null;
  const description = $('sr-desc').value || null;
  if (!role_id) { toast('اختر رولًا', 'error'); return; }
  try {
    await api('/api/selfroles', { method: 'POST', body: JSON.stringify({ role_id, label, emoji_id, description }) });
    toast('تمت الإضافة', 'success'); pageSelfRoles();
  } catch (e) { toast(e.message, 'error'); }
}

async function removeSelfRole(id) {
  if (!(await confirmModal('تأكيد', 'حذف هذا الرول من اللوحة؟'))) return;
  try {
    await api(`/api/selfroles/${id}`, { method: 'DELETE' });
    toast('تم الحذف', 'success'); pageSelfRoles();
  } catch (e) { toast(e.message, 'error'); }
}

// ============================================================
// Movie Night
// ============================================================
async function pageMovie() {
  const data = await api('/api/movie/status');
  const settings = await api('/api/settings');
  const active = data.active;
  const recent = data.recent || [];
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎬 إعدادات Movie Night</div></div>
      <div class="form-grid">
        <div class="form-row"><label>قناة السينما الصوتية</label>${channelSelect(settings.movie_voice_channel_id, 'movie_voice_channel_id', { types: [2, 13] })}</div>
        <div class="form-row"><label>قناة المراجعات</label>${channelSelect(settings.movie_reviews_channel_id, 'movie_reviews_channel_id', { types: [0] })}</div>
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="saveSettings(this)">💾 حفظ</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎥 ${active ? 'جلسة نشطة' : 'بدء جلسة'}</div></div>
      ${active ? `
        <div class="grid">
          <div class="card"><div class="label">🎥 الفيلم</div><div class="value" style="font-size:18px">${escapeHtml(active.movie_name)}</div></div>
          <div class="card"><div class="label">👥 المستلمون</div><div class="value">${active.recipientsCount}</div></div>
          <div class="card"><div class="label">⭐ المقيّمون</div><div class="value">${active.stats.count}</div></div>
          <div class="card"><div class="label">📊 المتوسط</div><div class="value">${active.stats.count > 0 ? active.stats.average.toFixed(2) + ' / 5' : '—'}</div></div>
        </div>
        <div class="btn-row"><button class="btn-danger" onclick="closeMovie()">🛑 إغلاق</button></div>
      ` : `
        <div class="form-row"><label>اسم الفيلم</label><input type="text" id="movie-name" placeholder="Interstellar"></div>
        <div class="btn-row"><button class="btn-primary" onclick="startMovie(this)">▶️ بدء</button></div>
      `}
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📅 الجلسات (${recent.length})</div></div>
      ${recent.length === 0 ? '<div class="empty">لا توجد جلسات.</div>' :
      `<table class="table"><thead><tr><th>الفيلم</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>
        ${recent.map((s) => `<tr>
          <td>${escapeHtml(s.movie_name)}</td>
          <td><span class="badge ${s.status === 'open' ? 'success' : 'muted'}">${s.status}</span></td>
          <td>${formatDate(s.started_at)}</td>
        </tr>`).join('')}
      </tbody></table>`}
    </div>`;
  attachSettingListeners();
}

async function startMovie(btn) {
  const name = $('movie-name')?.value?.trim();
  if (!name) { toast('أدخل اسم الفيلم', 'error'); return; }
  if (!(await confirmModal('تأكيد', `بدء "${name}"؟`))) return;
  btn.disabled = true;
  try {
    const res = await api('/api/movie/start', { method: 'POST', body: JSON.stringify({ movie: name }) });
    if (res.error) { toast(res.error, 'error'); return; }
    toast(`أُرسل لـ ${res.sent}/${res.total}`, 'success'); pageMovie();
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

async function closeMovie() {
  if (!(await confirmModal('تأكيد', 'إغلاق الجلسة؟'))) return;
  try {
    await api('/api/movie/close', { method: 'POST' });
    toast('تم الإغلاق', 'success'); pageMovie();
  } catch (e) { toast(e.message, 'error'); }
}

// ============================================================
// Media Show — with all customization + msAddChannel
// ============================================================
async function pageMediaShow() {
  const channels = await api('/api/media/channels');
  const archive = await api('/api/media/archive').catch(() => ({ channelId: null, valid: false, reason: 'unknown' }));
  const storage = await api('/api/media/storage').catch(() => null);
  const allChannels = discordChannels.filter(c => c.type === 0 || c.type === 5);
  const usedIds = new Set(channels.map(c => c.channel_id));
  const available = allChannels.filter(c => !usedIds.has(c.id));

  let archiveCard = '';
  {
    const statusIcon = archive.valid ? '✅' : (archive.channelId ? '⚠️' : '⛔');
    const statusText = archive.valid
      ? `متصل · #${escapeHtml(archive.channelName || '')}`
      : (archive.channelId ? `غير صالح — ${escapeHtml(archive.reason || '')}` : 'غير مضبوط (يستخدم القرص)');
    const permRows = archive.permissions
      ? `<div style="display:flex;gap:12px;flex-wrap:wrap;font-size:12px;margin-top:8px">
          ${['viewChannel','sendMessages','attachFiles','readMessageHistory'].map(k => {
            const ok = archive.permissions[k];
            return `<span class="badge ${ok ? 'success' : 'danger'}">${ok ? '✅' : '❌'} ${k}</span>`;
          }).join('')}
        </div>` : '';
    archiveCard = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">📦 قناة أرشيف الوسائط</div></div>
        <div class="panel-desc" style="margin-bottom:10px">تُخزَّن الصور والفيديوهات الجديدة في هذه القناة بدل تخزينها على القرص.</div>
        <div class="panel-desc" style="font-size:12px;margin-bottom:12px">
          ${statusIcon} <strong>الحالة:</strong> ${statusText}${permRows}
        </div>
        <div class="form-grid">
          <div class="form-row">
            <label>اختر قناة الأرشيف</label>
            <select id="ms-archive-channel">
              <option value="">— بدون (استخدام القرص) —</option>
              ${allChannels.map(c => `<option value="${c.id}" ${archive.channelId === c.id ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="btn-row" style="margin-top:14px">
          <button class="btn-primary" onclick="msSaveArchive(this)">💾 حفظ قناة الأرشيف</button>
        </div>
      </div>`;
  }

  let storageCard = '';
  if (storage && storage.ok) {
    const diskMb = (storage.disk.actualBytes / (1024 * 1024)).toFixed(2);
    storageCard = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">💾 إحصاءات التخزين</div></div>
        <div class="grid">
          <div class="card"><div class="label">📁 على القرص</div><div class="value">${diskMb} MB</div><div class="sub">${storage.disk.actualFiles} ملف · ${storage.disk.posts} منشور</div></div>
          <div class="card"><div class="label">📦 في الأرشيف</div><div class="value">${storage.archive.files}</div><div class="sub">ملف · لا يستهلك VPS</div></div>
          <div class="card"><div class="label">📊 الإجمالي</div><div class="value">${storage.total.dbFiles}</div><div class="sub">ملف · ${storage.total.posts} منشور</div></div>
        </div>
      </div>`;
  }

  contentArea.innerHTML = `
    ${archiveCard}
    ${storageCard}
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📸 إضافة قناة Media Show</div></div>
      <div class="form-grid">
        <div class="form-row">
          <label>القناة</label>
          <select id="ms-add-channel">
            <option value="">— اختر قناة —</option>
            ${available.map(c => `<option value="${c.id}">#${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="btn-row"><button class="btn-success" onclick="msAddChannel(this)">➕ إضافة قناة</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 قنوات Media Show (${channels.length})</div></div>
      ${channels.length === 0 ? '<div class="empty">لا توجد قنوات مضافة بعد.</div>' : channels.map(ch => renderMediaChannel(ch)).join('')}
    </div>`;
  attachSettingListeners();
}

async function msSaveArchive(btn) {
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '...';
  try {
    const sel = $('ms-archive-channel');
    const channelId = sel?.value || '';
    await api('/api/media/archive', { method: 'POST', body: JSON.stringify({ channelId }) });
    toast('✅ تم حفظ قناة الأرشيف', 'success');
    pageMediaShow();
  } catch (e) {
    toast('❌ ' + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

async function msAddChannel(btn) {
  const sel = $('ms-add-channel');
  const id = sel?.value;
  if (!id) { toast('اختر قناة', 'error'); return; }
  btn.disabled = true;
  try {
    await api('/api/media/channels', { method: 'POST', body: JSON.stringify({ channelId: id }) });
    toast('✅ تم إضافة القناة', 'success');
    pageMediaShow();
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

async function msToggle(id, enabled) {
  try {
    await api(`/api/media/channels/${id}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
    toast(enabled ? '✅ مفعّل' : '⏸️ معطّل', 'success');
    pageMediaShow();
  } catch (e) { toast(e.message, 'error'); }
}

async function msRemove(id) {
  if (!(await confirmModal('تأكيد', 'حذف هذه القناة؟'))) return;
  try {
    await api(`/api/media/channels/${id}`, { method: 'DELETE' });
    toast('تم الحذف', 'success');
    pageMediaShow();
  } catch (e) { toast(e.message, 'error'); }
}

async function msSave(channelId, btn) {
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '...';
  try {
    const values = {};
    document.querySelectorAll(`[data-ms-ch="${channelId}"][data-ms-field]`).forEach(el => {
      const key = el.dataset.msField;
      if (el.type === 'checkbox') values[key] = el.checked ? 1 : 0;
      else values[key] = el.value;
    });
    const emojiFields = [
      'author_emoji', 'reaction_emoji', 'comment_emoji', 'delete_emoji', 'viewall_emoji', 'share_emoji',
      'share_title_emoji', 'share_confirm_emoji', 'share_cancel_emoji',
      'button_open_post_emoji', 'viewall_prev_emoji', 'viewall_next_emoji',
    ];
    const looksInvalid = (v) => {
      if (!v || !v.trim()) return false;
      const t = v.trim();
      if (/^<a?:\w+:\d{17,20}>$/.test(t)) return false;
      if (/^\d{17,20}$/.test(t)) return false;
      return !/\p{Extended_Pictographic}/u.test(t) && !/[\u{1F1E6}-\u{1F1FF}]/u.test(t);
    };
    const badFields = emojiFields.filter(f => looksInvalid(values[f]));
    if (badFields.length > 0) {
      toast(`⚠️ حقول إيموجي مشبوهة: ${badFields.join(', ')} — ستُستبدل بالافتراضي`, 'info');
    }
    await api(`/api/media/channels/${channelId}`, { method: 'PUT', body: JSON.stringify(values) });
    toast('✅ تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

function renderMediaChannel(ch) {
  const chInfo = discordChannels.find(c => c.id === ch.channel_id);
  const name = chInfo ? `#${chInfo.name}` : ch.channel_id;
  const enabled = ch.enabled === 1;
  const authorEmoji = ch.author_emoji ?? '';
  const reactionEmoji = ch.reaction_emoji ?? '🎃';
  const commentEmoji = ch.comment_emoji ?? '💬';
  const deleteEmoji = ch.delete_emoji ?? '🗑️';
  const viewallEmoji = ch.viewall_emoji ?? '👥';
  const shareEmoji = ch.share_emoji ?? '📤';

  // Share interface
  const shareTitle = ch.share_title ?? 'مشاركة المنشور';
  const shareHint = ch.share_hint ?? 'اختر المستلمين ثم اضغط تأكيد.';
  const shareNote = ch.share_note ?? 'سيتم إرسال المنشور إلى المستلمين المحددين عبر رسالة خاصة.';
  const shareSelectPlaceholder = ch.share_select_placeholder ?? 'اختر مستلمًا أو أكثر...';
  const shareConfirmLabel = ch.share_confirm_label ?? 'تأكيد الإرسال';
  const shareCancelLabel = ch.share_cancel_label ?? 'إلغاء';
  const shareTitleEmoji = ch.share_title_emoji ?? '📤';
  const shareConfirmEmoji = ch.share_confirm_emoji ?? '✅';
  const shareCancelEmoji = ch.share_cancel_emoji ?? '❌';
  const shareColor = ch.share_color ?? '#f59e0b';
  const shareDmTitle = ch.share_dm_title ?? '📤 تمت مشاركة منشور معك';
  const shareSuccessMsg = ch.share_success_msg ?? '✅ تم الإرسال';
  const sharePartialMsg = ch.share_partial_msg ?? '⚠️ تعذّر إرسال رسالة خاصة إلى بعض المستلمين';
  const shareNoneMsg = ch.share_none_msg ?? '⚠️ لم تختر مستلمين';

  // View All buttons
  const btnOpenPostEmoji = ch.button_open_post_emoji ?? '🎃';
  const viewallPrevLabel = ch.viewall_prev_label ?? '';
  const viewallPrevEmoji = ch.viewall_prev_emoji ?? '◀️';
  const viewallNextLabel = ch.viewall_next_label ?? '';
  const viewallNextEmoji = ch.viewall_next_emoji ?? '▶️';

  return `
    <div class="panel" style="background:var(--bg-elev-2); margin-bottom:14px">
      <div class="panel-header" style="margin-bottom:14px">
        <div class="panel-title" style="font-size:15px">${enabled ? '✅' : '⏸️'} ${escapeHtml(name)}</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="msToggle('${ch.channel_id}', ${enabled ? 0 : 1})">${enabled ? '⏸️ إيقاف' : '▶️ تفعيل'}</button>
          <button class="btn-danger" style="padding:5px 10px;font-size:12px" onclick="msRemove('${ch.channel_id}')">🗑️ حذف</button>
        </div>
      </div>
      <div class="form-grid">
        <div class="form-row"><label>عنوان المنشور (يدعم {user})</label><input type="text" value="${escapeHtml(ch.title_format)}" data-ms-field="title_format" data-ms-ch="${ch.channel_id}"></div>
        <div class="form-row"><label>لون الـ Embed</label><input type="color" value="${escapeHtml(ch.color)}" data-ms-field="color" data-ms-ch="${ch.channel_id}"></div>
        <div class="form-row"><label>بادئة المتفاعلين</label><input type="text" value="${escapeHtml(ch.footer_from_label)}" data-ms-field="footer_from_label" data-ms-ch="${ch.channel_id}"></div>
        <div class="form-row"><label>نص "و N آخرين"</label><input type="text" value="${escapeHtml(ch.footer_others_label)}" data-ms-field="footer_others_label" data-ms-ch="${ch.channel_id}"></div>
        <div class="form-row"><label>اسم Thread</label><input type="text" value="${escapeHtml(ch.thread_name_format)}" data-ms-field="thread_name_format" data-ms-ch="${ch.channel_id}"></div>
      </div>

      <div class="panel" style="background:var(--bg-elev); margin-top:14px; padding:14px; border-radius:10px">
        <div style="font-size:13px; font-weight:600; color:#fff; margin-bottom:6px">🎨 تخصيص الإيموجيات</div>
        <div class="panel-desc" style="margin:0 0 12px; font-size:11px; color:var(--text-mute)">
          كل حقل يقبل: إيموجي Unicode واحد · <code>&lt;:name:id&gt;</code> · أو ID نقي. القيم غير الصالحة تُستبدل بالافتراضي.
        </div>
        <div class="form-grid">
          <div class="form-row"><label>إيموجي اسم الناشر</label><input type="text" value="${escapeHtml(authorEmoji)}" data-ms-field="author_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="🎃"></div>
          <div class="form-row"><label>إيموجي زر التفاعل</label><input type="text" value="${escapeHtml(reactionEmoji)}" data-ms-field="reaction_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="🎃"></div>
          <div class="form-row"><label>إيموجي زر التعليق</label><input type="text" value="${escapeHtml(commentEmoji)}" data-ms-field="comment_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="💬"></div>
          <div class="form-row"><label>إيموجي زر الحذف</label><input type="text" value="${escapeHtml(deleteEmoji)}" data-ms-field="delete_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="🗑️"></div>
          <div class="form-row"><label>إيموجي زر View All</label><input type="text" value="${escapeHtml(viewallEmoji)}" data-ms-field="viewall_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="👥"></div>
          <div class="form-row"><label>إيموجي زر المشاركة</label><input type="text" value="${escapeHtml(shareEmoji)}" data-ms-field="share_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="📤"></div>
        </div>
      </div>

      <div class="panel" style="background:var(--bg-elev); margin-top:14px; padding:14px; border-radius:10px">
        <div style="font-size:13px; font-weight:600; color:#fff; margin-bottom:6px">📤 تخصيص واجهة المشاركة</div>
        <div class="form-grid">
          <div class="form-row"><label>العنوان</label><input type="text" value="${escapeHtml(shareTitle)}" data-ms-field="share_title" data-ms-ch="${ch.channel_id}" maxlength="150"></div>
          <div class="form-row"><label>النص التوضيحي</label><input type="text" value="${escapeHtml(shareHint)}" data-ms-field="share_hint" data-ms-ch="${ch.channel_id}" maxlength="300"></div>
          <div class="form-row"><label>Placeholder القائمة</label><input type="text" value="${escapeHtml(shareSelectPlaceholder)}" data-ms-field="share_select_placeholder" data-ms-ch="${ch.channel_id}" maxlength="100"></div>
          <div class="form-row"><label>نص زر التأكيد</label><input type="text" value="${escapeHtml(shareConfirmLabel)}" data-ms-field="share_confirm_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>نص زر الإلغاء</label><input type="text" value="${escapeHtml(shareCancelLabel)}" data-ms-field="share_cancel_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>إيموجي العنوان</label><input type="text" value="${escapeHtml(shareTitleEmoji)}" data-ms-field="share_title_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="📤"></div>
          <div class="form-row"><label>إيموجي التأكيد</label><input type="text" value="${escapeHtml(shareConfirmEmoji)}" data-ms-field="share_confirm_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="✅"></div>
          <div class="form-row"><label>إيموجي الإلغاء</label><input type="text" value="${escapeHtml(shareCancelEmoji)}" data-ms-field="share_cancel_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="❌"></div>
          <div class="form-row"><label>لون واجهة المشاركة</label><input type="color" value="${escapeHtml(shareColor)}" data-ms-field="share_color" data-ms-ch="${ch.channel_id}"></div>
          <div class="form-row"><label>عنوان الـ DM</label><input type="text" value="${escapeHtml(shareDmTitle)}" data-ms-field="share_dm_title" data-ms-ch="${ch.channel_id}" maxlength="150"></div>
          <div class="form-row"><label>رسالة النجاح</label><input type="text" value="${escapeHtml(shareSuccessMsg)}" data-ms-field="share_success_msg" data-ms-ch="${ch.channel_id}" maxlength="200"></div>
          <div class="form-row"><label>رسالة الفشل الجزئي</label><input type="text" value="${escapeHtml(sharePartialMsg)}" data-ms-field="share_partial_msg" data-ms-ch="${ch.channel_id}" maxlength="200"></div>
          <div class="form-row"><label>رسالة عدم الاختيار</label><input type="text" value="${escapeHtml(shareNoneMsg)}" data-ms-field="share_none_msg" data-ms-ch="${ch.channel_id}" maxlength="200"></div>
        </div>
      </div>

      <div class="panel" style="background:var(--bg-elev); margin-top:14px; padding:14px; border-radius:10px">
        <div style="font-size:13px; font-weight:600; color:#fff; margin-bottom:6px">👁️ تخصيص أزرار View All</div>
        <div class="panel-desc" style="margin:0 0 12px; font-size:11px; color:var(--text-mute)">اترك الـ Label فارغًا لاستخدام الإيموجي فقط.</div>
        <div class="form-grid">
          <div class="form-row"><label>زر View All — النص</label><input type="text" value="${escapeHtml(ch.button_view_all_label)}" data-ms-field="button_view_all_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>زر فتح المنشور — النص</label><input type="text" value="${escapeHtml(ch.button_open_post_label)}" data-ms-field="button_open_post_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>زر فتح المنشور — الإيموجي</label><input type="text" value="${escapeHtml(btnOpenPostEmoji)}" data-ms-field="button_open_post_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="🎃"></div>
          <div class="form-row"><label>زر السابق — النص</label><input type="text" value="${escapeHtml(viewallPrevLabel)}" data-ms-field="viewall_prev_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>زر السابق — الإيموجي</label><input type="text" value="${escapeHtml(viewallPrevEmoji)}" data-ms-field="viewall_prev_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="◀️"></div>
          <div class="form-row"><label>زر التالي — النص</label><input type="text" value="${escapeHtml(viewallNextLabel)}" data-ms-field="viewall_next_label" data-ms-ch="${ch.channel_id}" maxlength="80"></div>
          <div class="form-row"><label>زر التالي — الإيموجي</label><input type="text" value="${escapeHtml(viewallNextEmoji)}" data-ms-field="viewall_next_emoji" data-ms-ch="${ch.channel_id}" maxlength="100" placeholder="▶️"></div>
        </div>
      </div>

      <div class="form-grid" style="margin-top:12px">
        <div class="form-row"><label>سماح الإدارة بالتعديل</label><label class="switch"><input type="checkbox" ${ch.allow_admin_edit ? 'checked' : ''} data-ms-field="allow_admin_edit" data-ms-ch="${ch.channel_id}" data-type="bool"><span class="track"></span><span class="label-text">${ch.allow_admin_edit ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>سماح الإدارة بالحذف</label><label class="switch"><input type="checkbox" ${ch.allow_admin_delete ? 'checked' : ''} data-ms-field="allow_admin_delete" data-ms-ch="${ch.channel_id}" data-type="bool"><span class="track"></span><span class="label-text">${ch.allow_admin_delete ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>تجاهل البوتات</label><label class="switch"><input type="checkbox" ${ch.ignore_bots ? 'checked' : ''} data-ms-field="ignore_bots" data-ms-ch="${ch.channel_id}" data-type="bool"><span class="track"></span><span class="label-text">${ch.ignore_bots ? 'مفعّل' : 'معطّل'}</span></label></div>
      </div>
      <div class="btn-row" style="margin-top:14px"><button class="btn-primary" onclick="msSave('${ch.channel_id}', this)">💾 حفظ</button></div>
    </div>`;
}

// ============================================================
// Support
// ============================================================
async function pageSupport() {
  const settings = await api('/api/support/settings');
  const tickets = await api('/api/support/tickets').catch(() => []);
  const suggestions = await api('/api/support/suggestions').catch(() => []);
  const cfg = (k) => settings[k] ?? '';
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🎫 Support Center (V2)</div>
        <button class="btn-primary" onclick="supportPublish(this)">📤 نشر/تحديث اللوحة</button>
      </div>
      <div class="form-grid">
        <div class="form-row"><label>الحالة</label><label class="switch"><input type="checkbox" id="sup-enabled" ${cfg('support_enabled') === 'true' ? 'checked' : ''}><span class="track"></span><span class="label-text">${cfg('support_enabled') === 'true' ? 'مفعّل' : 'معطّل'}</span></label></div>
        <div class="form-row"><label>قناة اللوحة</label>${channelSelect(cfg('support_panel_channel'), 'support_panel_channel', { types: [0] })}</div>
        <div class="form-row"><label>فئة التذاكر</label>${channelSelect(cfg('support_ticket_category'), 'support_ticket_category', { types: [4] })}</div>
        <div class="form-row"><label>قناة الاقتراحات</label>${channelSelect(cfg('support_suggestions_channel'), 'support_suggestions_channel', { types: [0] })}</div>
        <div class="form-row"><label>قناة الأرشفة</label>${channelSelect(cfg('support_transcript_channel'), 'support_transcript_channel', { types: [0] })}</div>
        <div class="form-row"><label>رول الإدارة</label><select data-setting="support_admin_role">
          <option value="">— بدون —</option>
          ${discordRoles.map(r => `<option value="${r.id}" ${cfg('support_admin_role') === r.id ? 'selected' : ''}>${escapeHtml(r.name)}</option>`).join('')}
        </select></div>
        <div class="form-row"><label>الحد الأقصى للتذاكر</label><input type="number" id="sup-max" value="${cfg('support_max_open_per_user') || '3'}"></div>
      </div>
      <div class="form-grid" style="margin-top:14px">
        <div class="form-row"><label>عنوان اللوحة</label><input type="text" id="sup-title" value="${escapeHtml(cfg('support_title'))}"></div>
        <div class="form-row"><label>لون اللوحة</label><input type="color" id="sup-color" value="${cfg('support_color') || '#c3c3c3'}"></div>
      </div>
      <div class="form-row"><label>وصف اللوحة</label><textarea id="sup-desc" rows="4">${escapeHtml(cfg('support_description'))}</textarea></div>
      <div class="panel" style="background:var(--bg-elev-2); margin-top:14px; padding:14px; border-radius:10px">
        <div style="font-size:13px; font-weight:600; color:#fff; margin-bottom:12px">🎯 نص قائمة الخدمات</div>
        <div class="form-grid">
          <div class="form-row"><label>نص Placeholder</label><input type="text" id="sup-placeholder-text" value="${escapeHtml(cfg('support_select_placeholder'))}" maxlength="150"></div>
          <div class="form-row"><label>الإيموجي البادئ</label><input type="text" id="sup-placeholder-emoji" value="${escapeHtml(cfg('support_select_placeholder_emoji'))}" maxlength="40"></div>
        </div>
      </div>
      <div class="form-grid" style="margin-top:14px">
        <div class="form-row"><label>Support — Label</label><input type="text" id="sup-opt-sup-label" value="${escapeHtml(cfg('support_option_support_label'))}"></div>
        <div class="form-row"><label>Support — Emoji</label><input type="text" id="sup-opt-sup-emoji" value="${escapeHtml(cfg('support_option_support_emoji'))}"></div>
        <div class="form-row"><label>Suggestions — Label</label><input type="text" id="sup-opt-sg-label" value="${escapeHtml(cfg('support_option_suggestion_label'))}"></div>
        <div class="form-row"><label>Suggestions — Emoji</label><input type="text" id="sup-opt-sg-emoji" value="${escapeHtml(cfg('support_option_suggestion_emoji'))}"></div>
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="supportSave(this)">💾 حفظ الإعدادات</button></div>
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 التذاكر (${tickets.length})</div></div>
      ${tickets.length === 0 ? '<div class="empty">لا توجد تذاكر.</div>' :
      `<table class="table">
        <thead><tr><th>#</th><th>صاحبها</th><th>الموضوع</th><th>الحالة</th><th>أرشفة</th><th>التاريخ</th></tr></thead>
        <tbody>${tickets.slice(0, 40).map(t => `<tr>
          <td><code>#${t.number}</code></td><td><code>${t.user_id}</code></td>
          <td>${escapeHtml(t.subject)}</td>
          <td><span class="badge ${t.status === 'open' ? 'success' : 'muted'}">${t.status}</span></td>
          <td>${t.transcript_sent ? '<span class="badge success">✅</span>' : '<span class="badge muted">—</span>'}</td>
          <td>${formatDate(t.created_at)}</td>
        </tr>`).join('')}</tbody></table>`}
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">💡 الاقتراحات (${suggestions.length})</div></div>
      ${suggestions.length === 0 ? '<div class="empty">لا توجد اقتراحات.</div>' :
      `<table class="table">
        <thead><tr><th>#</th><th>العنوان</th><th>الحالة</th><th>👍/👎</th><th>التاريخ</th></tr></thead>
        <tbody>${suggestions.slice(0, 40).map(s => `<tr>
          <td><code>#${s.id}</code></td><td>${escapeHtml(s.title)}</td>
          <td><span class="badge ${s.status === 'approved' ? 'success' : s.status === 'rejected' ? 'danger' : 'warn'}">${s.status}</span></td>
          <td>${s.votes.up} / ${s.votes.down}</td>
          <td>${formatDate(s.created_at)}</td>
        </tr>`).join('')}</tbody></table>`}
    </div>`;
  attachSettingListeners();
}

async function supportSave(btn) {
  btn.disabled = true;
  try {
    const values = {
      support_enabled: $('sup-enabled').checked ? 'true' : 'false',
      support_panel_channel: document.querySelector('[data-setting="support_panel_channel"]').value,
      support_ticket_category: document.querySelector('[data-setting="support_ticket_category"]').value,
      support_suggestions_channel: document.querySelector('[data-setting="support_suggestions_channel"]').value,
      support_transcript_channel: document.querySelector('[data-setting="support_transcript_channel"]').value,
      support_admin_role: document.querySelector('[data-setting="support_admin_role"]').value,
      support_max_open_per_user: $('sup-max').value,
      support_title: $('sup-title').value,
      support_description: $('sup-desc').value,
      support_color: $('sup-color').value,
      support_select_placeholder: ($('sup-placeholder-text')?.value ?? '').trim(),
      support_select_placeholder_emoji: ($('sup-placeholder-emoji')?.value ?? '').trim(),
      support_option_support_label: $('sup-opt-sup-label').value,
      support_option_support_emoji: $('sup-opt-sup-emoji').value,
      support_option_suggestion_label: $('sup-opt-sg-label').value,
      support_option_suggestion_emoji: $('sup-opt-sg-emoji').value,
    };
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ values }) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; }
}

async function supportPublish(btn) {
  btn.disabled = true; btn.textContent = '...';
  try {
    const res = await api('/api/support/publish', { method: 'POST' });
    if (res.ok) toast('✅ تم نشر اللوحة', 'success');
    else toast(res.error || 'فشل', 'error');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = '📤 نشر/تحديث اللوحة'; }
}

// ============================================================
// Text Customizer
// ============================================================
let textRegistryState = { texts: [], categories: [], colors: [], filter: 'all', search: '', editBuffer: {}, diagnostics: null, loadingError: null };

async function pageTexts() {
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل النصوص...</div>';
  textRegistryState.loadingError = null;
  try {
    const data = await api('/api/texts/registry');
    textRegistryState.texts = Array.isArray(data.texts) ? data.texts : [];
    textRegistryState.categories = Array.isArray(data.categories) ? data.categories : [];
    textRegistryState.colors = Array.isArray(data.colors) ? data.colors : [];
    textRegistryState.diagnostics = data.diagnostics || null;
    textRegistryState.editBuffer = {};
    contentArea.innerHTML = renderTextsPage();
    attachTextsListeners();
  } catch (e) {
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">✏️ Text Customizer</div></div>
        <div class="panel-desc" style="color:#ef4444">❌ فشل: <code>${escapeHtml(e.message)}</code></div>
        <div class="btn-row"><button class="btn-primary" onclick="pageTexts()">🔄 إعادة المحاولة</button></div>
      </div>`;
  }
}

function renderTextsPage() {
  const { texts, categories, colors, filter, search, diagnostics } = textRegistryState;
  let filtered = [...texts];
  if (filter !== 'all') filtered = filtered.filter(t => t.category === filter);
  if (search) {
    const q = search.toLowerCase();
    filtered = filtered.filter(t =>
      t.key.toLowerCase().includes(q) ||
      (t.description || '').toLowerCase().includes(q) ||
      (t.defaultValue || '').toLowerCase().includes(q) ||
      (t.currentValue || '').toLowerCase().includes(q)
    );
  }
  const customized = texts.filter(t => t.isCustomized).length;
  return `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">✏️ Text Customizer</div>
        <div class="btn-row" style="margin:0">
          <input type="text" id="text-search" placeholder="🔍 بحث..." value="${escapeHtml(search)}" style="min-width:200px">
          <select id="text-filter">
            <option value="all" ${filter === 'all' ? 'selected' : ''}>جميع الفئات</option>
            ${categories.map(c => `<option value="${c}" ${filter === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
          </select>
          <button class="btn-secondary" onclick="pageTexts()">🔄</button>
        </div>
      </div>
      <div class="panel-desc">📝 <strong>${texts.length}</strong> نص · <strong>${customized}</strong> مُخصَّص · <strong>${colors.length}</strong> لون</div>
      ${colors.length > 0 ? `
        <div class="panel" style="background:var(--bg-elev); margin-top:14px; padding:14px; border-radius:10px">
          <div style="font-size:14px; font-weight:600; color:#fff; margin-bottom:12px">🎨 ألوان Container</div>
          <div class="form-grid">
            ${colors.map(c => `
              <div class="form-row">
                <label>${escapeHtml(c.description)} <small style="color:#8e8e8e">(${escapeHtml(c.key)})</small></label>
                <div style="display:flex;gap:8px;align-items:center">
                  <input type="color" value="${c.currentValue}" data-color-key="${c.key}" style="width:60px;height:36px">
                  <input type="text" value="${c.currentValue}" data-color-text="${c.key}" style="flex:1">
                  <button class="btn-success" style="padding:5px 10px;font-size:12px" onclick="saveColor('${c.key}')">💾</button>
                  <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="resetColorKey('${c.key}')">↺</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>` : ''}
    </div>
    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 النصوص (${filtered.length})</div></div>
      ${filtered.length === 0 ? `<div class="empty">لا توجد نصوص مطابقة.</div>` : `
        <table class="table">
          <thead><tr><th>المفتاح</th><th>الوصف</th><th>القيمة</th><th>المتغيرات</th><th>الحالة</th><th></th></tr></thead>
          <tbody>${filtered.map(t => {
            const value = textRegistryState.editBuffer[t.key] ?? t.currentValue;
            const isLong = value.includes('\n') || value.length > 80;
            return `
              <tr>
                <td><code style="font-size:11px">${escapeHtml(t.key)}</code></td>
                <td style="font-size:12px">${escapeHtml(t.description || '—')}</td>
                <td style="min-width:280px">${isLong
                  ? `<textarea data-text-key="${escapeHtml(t.key)}" rows="3" style="width:100%">${escapeHtml(value)}</textarea>`
                  : `<input type="text" value="${escapeHtml(value)}" data-text-key="${escapeHtml(t.key)}" style="width:100%">`}</td>
                <td style="font-size:11px">${(t.variables || []).length > 0 ? (t.variables || []).map(v => `<code>{${escapeHtml(v)}}</code>`).join(' ') : '—'}</td>
                <td>${t.isCustomized ? '<span class="badge success">مُخصَّص</span>' : '<span class="badge muted">افتراضي</span>'}</td>
                <td style="white-space:nowrap">
                  <button class="btn-success" style="padding:5px 10px;font-size:12px" onclick="saveTextKey('${escapeHtml(t.key)}')">💾</button>
                  <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="resetTextKey('${escapeHtml(t.key)}')">↺</button>
                </td>
              </tr>`;
          }).join('')}</tbody>
        </table>`}
    </div>`;
}

function attachTextsListeners() {
  const search = $('text-search');
  if (search) search.addEventListener('input', (e) => {
    textRegistryState.search = e.target.value;
    clearTimeout(window.__textsDebounce);
    window.__textsDebounce = setTimeout(() => {
      contentArea.innerHTML = renderTextsPage(); attachTextsListeners();
    }, 300);
  });
  const filter = $('text-filter');
  if (filter) filter.addEventListener('change', (e) => {
    textRegistryState.filter = e.target.value;
    contentArea.innerHTML = renderTextsPage(); attachTextsListeners();
  });
  document.querySelectorAll('[data-text-key]').forEach(el => {
    el.addEventListener('input', (e) => { textRegistryState.editBuffer[e.target.dataset.textKey] = e.target.value; });
  });
  document.querySelectorAll('[data-color-key]').forEach(el => {
    el.addEventListener('input', (e) => {
      const key = e.target.dataset.colorKey;
      const textEl = document.querySelector(`[data-color-text="${key}"]`);
      if (textEl) textEl.value = e.target.value;
    });
  });
}

async function saveTextKey(key) {
  const input = document.querySelector(`[data-text-key="${key}"]`);
  if (!input) return;
  try {
    await api('/api/texts/registry/save', { method: 'POST', body: JSON.stringify({ key, value: input.value }) });
    toast('✅ تم الحفظ', 'success');
    delete textRegistryState.editBuffer[key];
    pageTexts();
  } catch (e) { toast(e.message, 'error'); }
}

async function resetTextKey(key) {
  if (!(await confirmModal('تأكيد', 'إعادة هذا النص إلى القيمة الافتراضية؟'))) return;
  try {
    await api('/api/texts/registry/reset', { method: 'POST', body: JSON.stringify({ key }) });
    toast('✅ تمت الاستعادة', 'success'); pageTexts();
  } catch (e) { toast(e.message, 'error'); }
}

async function saveColor(key) {
  const textInput = document.querySelector(`[data-color-text="${key}"]`);
  if (!textInput) return;
  const value = textInput.value.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) { toast('صيغة اللون غير صحيحة', 'error'); return; }
  try {
    await api('/api/texts/registry/color', { method: 'POST', body: JSON.stringify({ key, value }) });
    toast('✅ تم حفظ اللون', 'success'); pageTexts();
  } catch (e) { toast(e.message, 'error'); }
}

async function resetColorKey(key) {
  if (!(await confirmModal('تأكيد', 'إعادة اللون إلى الافتراضي؟'))) return;
  try {
    await api('/api/texts/registry/color/reset', { method: 'POST', body: JSON.stringify({ key }) });
    toast('✅ تمت الاستعادة', 'success'); pageTexts();
  } catch (e) { toast(e.message, 'error'); }
}

// ============================================================
// Emoji Manager
// ============================================================
async function pageEmojis() {
  const list = await api('/api/emojis');
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">😀 إدارة الإيموجيات</div>
        <button class="btn-secondary" onclick="resetAllEmojis()">↺ استعادة الكل</button>
      </div>
      <table class="table">
        <thead><tr><th>المعاينة</th><th>المفتاح</th><th>الوصف</th><th>القيمة</th><th></th></tr></thead>
        <tbody>${list.map(e => `
          <tr>
            <td style="font-size:22px">${escapeHtml(e.resolved || e.value)}</td>
            <td><code>${escapeHtml(e.key)}</code></td>
            <td>${escapeHtml(e.description || '—')}</td>
            <td><input type="text" value="${escapeHtml(e.value)}" data-emoji-key="${escapeHtml(e.key)}" style="min-width:200px"></td>
            <td>
              <button class="btn-success" style="padding:5px 10px;font-size:12px" onclick="saveEmoji('${escapeHtml(e.key)}')">حفظ</button>
              <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="resetEmoji('${escapeHtml(e.key)}')">↺</button>
            </td>
          </tr>`).join('')}</tbody>
      </table>
    </div>`;
}

async function saveEmoji(key) {
  const input = document.querySelector(`[data-emoji-key="${key}"]`);
  if (!input) return;
  try {
    await api(`/api/emojis/${key}`, { method: 'POST', body: JSON.stringify({ value: input.value }) });
    toast('تم الحفظ', 'success'); pageEmojis();
  } catch (e) { toast(e.message, 'error'); }
}

async function resetEmoji(key) {
  try {
    await api(`/api/emojis/${key}/reset`, { method: 'POST' });
    toast('تمت الاستعادة', 'success'); pageEmojis();
  } catch (e) { toast(e.message, 'error'); }
}

async function resetAllEmojis() {
  if (!(await confirmModal('تأكيد', 'استعادة جميع الإيموجيات الافتراضية؟'))) return;
  try {
    await api('/api/emojis/reset-all', { method: 'POST' });
    toast('تمت الاستعادة', 'success'); pageEmojis();
  } catch (e) { toast(e.message, 'error'); }
}

// ============================================================
// Message Builder
// ============================================================
let builderState = { 
  mode: 'classic',
  content: '', 
  embeds: [], 
  buttons: [], 
  v2Components: [],
  v2Content: '',
  v2Color: '#c3c3c3',
  channelId: '' 
};

async function pageBuilder() {
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🛠️ Message Builder</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-secondary" onclick="mbLoadDrafts()">📁 المسودات</button>
          <button class="btn-secondary" onclick="mbImportJSON()">⬆️ استيراد</button>
          <button class="btn-secondary" onclick="mbExportJSON()">⬇️ تصدير</button>
        </div>
      </div>
      
      <div class="form-row" style="margin-bottom: 20px;">
        <label>نمط الرسالة (Mode)</label>
        <select id="mb-mode" onchange="mbSetMode(this.value)" style="max-width: 300px;">
          <option value="classic" ${builderState.mode === 'classic' ? 'selected' : ''}>Classic (Embeds & Buttons)</option>
          <option value="v2" ${builderState.mode === 'v2' ? 'selected' : ''}>Components V2 (Modern UI)</option>
        </select>
      </div>

      <div style="display:grid; grid-template-columns: 1fr 1fr; gap: 20px; align-items:start">
        <div>
          <div class="form-row"><label>القناة</label><select id="mb-channel">${discordChannels.filter(c=>c.type===0||c.type===5).map(c=>`<option value="${c.id}">#${escapeHtml(c.name)}</option>`).join('')}</select></div>
          
          <div id="mb-classic-editor" style="display: ${builderState.mode === 'classic' ? 'block' : 'none'};">
            <div class="form-row"><label>المحتوى (Content)</label><textarea id="mb-content" rows="4" oninput="mbUpdate('content', this.value)">${escapeHtml(builderState.content)}</textarea></div>
            <div class="form-row"><label>Allowed Mentions</label><label class="switch"><input type="checkbox" id="mb-allow-everyone"><span class="track"></span><span class="label-text">السماح بـ @everyone</span></label></div>
            
            <div class="panel" style="background:var(--bg-elev-2); margin-top:14px">
              <div class="panel-header" style="margin-bottom:10px"><div class="panel-title" style="font-size:14px">Embeds</div><button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="mbAddEmbed()">+ إضافة</button></div>
              <div id="mb-embeds-list"></div>
            </div>

            <div class="panel" style="background:var(--bg-elev-2); margin-top:14px">
              <div class="panel-header" style="margin-bottom:10px"><div class="panel-title" style="font-size:14px">Buttons</div><button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="mbAddButton()">+ إضافة</button></div>
              <div id="mb-buttons-list"></div>
            </div>
          </div>

          <div id="mb-v2-editor" style="display: ${builderState.mode === 'v2' ? 'block' : 'none'};">
            
            <div class="panel" style="background:var(--bg-elev-2); margin-bottom:14px">
              <div class="panel-header" style="margin-bottom:10px"><div class="panel-title" style="font-size:14px">إعدادات الحاوية (Container)</div></div>
              
              <!-- ✅ هنا تم إضافة حقل المنشن -->
              <div class="form-row" style="position: relative;">
                <label>المحتوى العلوي (Content)</label>
                <textarea id="mb-v2-content-input" rows="3" oninput="builderState.v2Content=this.value; renderBuilderPreview(); mbHandleMentionInput(this);">${escapeHtml(builderState.v2Content)}</textarea>
                <div id="mb-mention-dropdown" class="mention-dropdown hidden"></div>
              </div>
              <!-- ============================== -->

              <div class="form-row">
                <label>لون طرف الحاوية (Accent Color)</label>
                <div style="display:flex; gap:8px;">
                  <input type="color" value="${builderState.v2Color}" oninput="builderState.v2Color=this.value; $('mb-v2-color-hex').value=this.value; renderBuilderPreview();" style="width:50px;">
                  <input type="text" id="mb-v2-color-hex" value="${builderState.v2Color}" oninput="builderState.v2Color=this.value; renderBuilderPreview();" style="flex:1;">
                </div>
              </div>
            </div>

            <div class="panel" style="background:var(--bg-elev-2); margin-bottom:14px">
              <div class="panel-header" style="margin-bottom:10px"><div class="panel-title" style="font-size:14px">إضافة عنصر (V2)</div></div>
              <div class="btn-row" style="margin-top:0">
                <button class="btn-secondary" onclick="mbAddV2('text')">+ نص / عنوان</button>
                <button class="btn-secondary" onclick="mbAddV2('separator')">+ فاصل (Separator)</button>
                <button class="btn-secondary" onclick="mbAddV2('section')">+ قسم مع صورة (Section)</button>
                <button class="btn-secondary" onclick="mbAddV2('gallery')">+ معرض صور (Gallery)</button>
                <button class="btn-success" onclick="mbAddV2('link_button')">+ زر رابط (Link Button)</button>
              </div>
            </div>
            <div id="mb-v2-list"></div>
          </div>

          <div class="btn-row" style="margin-top:20px">
            <button class="btn-primary" onclick="mbSend(this)">📤 إرسال</button>
            <button class="btn-secondary" onclick="mbSaveDraft()">💾 حفظ كمسودة</button>
            <button class="btn-danger" onclick="mbReset()">🗑️ مسح</button>
          </div>
        </div>
        
        <div>
          <div class="panel-header"><div class="panel-title">👁️ المعاينة الحية</div></div>
          <div id="mb-preview" style="background:#1e1f22; border-radius:8px; padding:16px; min-height:400px; display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </div>
    </div>`;
  
  $('mb-channel').addEventListener('change', (e) => { builderState.channelId = e.target.value; });
  builderState.channelId = $('mb-channel').value || '';
  
  if (builderState.mode === 'classic') {
    renderBuilderEmbeds(); 
    renderBuilderButtons();
  } else {
    renderBuilderV2();
  }
  renderBuilderPreview();
}

function mbSetMode(mode) {
  builderState.mode = mode;
  $('mb-classic-editor').style.display = mode === 'classic' ? 'block' : 'none';
  $('mb-v2-editor').style.display = mode === 'v2' ? 'block' : 'none';
  if (mode === 'classic') { 
    renderBuilderEmbeds(); 
    renderBuilderButtons(); 
  } else { 
    renderBuilderV2(); 
  }
  renderBuilderPreview();
}

// ===== V2 Functions =====
function mbAddV2(type) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2,5);
  if (type === 'text') builderState.v2Components.push({ id, type, content: 'نص جديد...' });
  if (type === 'separator') builderState.v2Components.push({ id, type, divider: true, spacing: 'small' });
  if (type === 'section') builderState.v2Components.push({ id, type, content: 'عنوان القسم', accessoryUrl: '' });
  if (type === 'gallery') builderState.v2Components.push({ id, type, imageUrls: '' });
  if (type === 'link_button') builderState.v2Components.push({ id, type: 'link_button', label: 'الموقع', url: 'https://example.com', emoji: '🔗' });
  renderBuilderV2(); renderBuilderPreview();
}

function mbMoveV2(id, dir) {
  const idx = builderState.v2Components.findIndex(c => c.id === id);
  if (idx < 0) return;
  const newIdx = idx + dir;
  if (newIdx < 0 || newIdx >= builderState.v2Components.length) return;
  const temp = builderState.v2Components[idx];
  builderState.v2Components[idx] = builderState.v2Components[newIdx];
  builderState.v2Components[newIdx] = temp;
  renderBuilderV2(); renderBuilderPreview();
}

function mbRemoveV2(id) {
  builderState.v2Components = builderState.v2Components.filter(c => c.id !== id);
  renderBuilderV2(); renderBuilderPreview();
}

function mbUpdateV2(id, field, value) {
  const c = builderState.v2Components.find(x => x.id === id);
  if (c) { c[field] = value; renderBuilderPreview(); }
}

function renderBuilderV2() {
  const box = $('mb-v2-list');
  if (!box) return;
  if (builderState.v2Components.length === 0) {
    box.innerHTML = '<div class="empty">لا توجد عناصر. أضف نصاً أو فاصلاً للبدء.</div>';
    return;
  }
  
  box.innerHTML = builderState.v2Components.map((c, i) => {
    let innerHtml = '';
    if (c.type === 'text') {
      innerHtml = `<textarea rows="3" style="width:100%" oninput="mbUpdateV2('${c.id}', 'content', this.value)">${escapeHtml(c.content||'')}</textarea>`;
    } else if (c.type === 'separator') {
      innerHtml = `
        <div class="form-grid" style="margin:0">
          <div class="form-row"><label>خط الفصل (Divider)</label>
            <select onchange="mbUpdateV2('${c.id}', 'divider', this.value === 'true')">
              <option value="true" ${c.divider ? 'selected' : ''}>مفعّل (خط)</option>
              <option value="false" ${!c.divider ? 'selected' : ''}>معطّل (فراغ فقط)</option>
            </select>
          </div>
          <div class="form-row"><label>المسافة (Spacing)</label>
            <select onchange="mbUpdateV2('${c.id}', 'spacing', this.value)">
              <option value="small" ${c.spacing === 'small' ? 'selected' : ''}>صغيرة (Small)</option>
              <option value="large" ${c.spacing === 'large' ? 'selected' : ''}>كبيرة (Large)</option>
            </select>
          </div>
        </div>`;
    } else if (c.type === 'section') {
      innerHtml = `
        <textarea rows="2" style="width:100%;margin-bottom:8px;" placeholder="نص القسم..." oninput="mbUpdateV2('${c.id}', 'content', this.value)">${escapeHtml(c.content||'')}</textarea>
        <input type="url" style="width:100%" placeholder="رابط الصورة المصغرة (Thumbnail URL)" value="${escapeHtml(c.accessoryUrl||'')}" oninput="mbUpdateV2('${c.id}', 'accessoryUrl', this.value)">
      `;
    } else if (c.type === 'gallery') {
      innerHtml = `<input type="text" style="width:100%" placeholder="روابط الصور مفصولة بفاصلة ," value="${escapeHtml(c.imageUrls||'')}" oninput="mbUpdateV2('${c.id}', 'imageUrls', this.value)">`;
    } else if (c.type === 'link_button') {
      innerHtml = `
        <div class="form-grid" style="margin:0">
          <div class="form-row"><label>نص الزر (Label)</label><input type="text" value="${escapeHtml(c.label||'')}" oninput="mbUpdateV2('${c.id}', 'label', this.value)"></div>
          <div class="form-row"><label>الرابط (URL)</label><input type="url" value="${escapeHtml(c.url||'')}" oninput="mbUpdateV2('${c.id}', 'url', this.value)"></div>
          <div class="form-row"><label>الإيموجي (Emoji)</label><input type="text" value="${escapeHtml(c.emoji||'')}" oninput="mbUpdateV2('${c.id}', 'emoji', this.value)"></div>
        </div>`;
    }

    return `
      <div class="panel" style="background:var(--bg-elev);margin-bottom:10px;border:1px solid var(--border);">
        <div class="panel-header" style="margin-bottom:8px;padding-bottom:8px;">
          <div class="panel-title" style="font-size:13px; text-transform:uppercase; color:#8e8e8e;">
            ${c.type === 'text' ? '📝 نص / Text' : c.type === 'separator' ? '➖ فاصل / Separator' : c.type === 'section' ? '🖼️ قسم / Section' : c.type === 'gallery' ? '🌄 معرض / Gallery' : '🔗 زر رابط / Link Button'}
          </div>
          <div>
            <button class="btn-secondary" style="padding:2px 6px;font-size:11px" onclick="mbMoveV2('${c.id}', -1)" ${i === 0 ? 'disabled' : ''}>⬆️</button>
            <button class="btn-secondary" style="padding:2px 6px;font-size:11px" onclick="mbMoveV2('${c.id}', 1)" ${i === builderState.v2Components.length - 1 ? 'disabled' : ''}>⬇️</button>
            <button class="btn-danger" style="padding:2px 6px;font-size:11px" onclick="mbRemoveV2('${c.id}')">✕</button>
          </div>
        </div>
        ${innerHtml}
      </div>`;
  }).join('');
}

// ===== CLASSIC FUNCTIONS (RESTORED) =====
function mbUpdate(field, value) { builderState[field] = value; renderBuilderPreview(); }

function mbAddEmbed() {
  if (builderState.embeds.length >= 10) { toast('الحد الأقصى 10 Embeds', 'error'); return; }
  builderState.embeds.push({ title: '', description: '', color: '#c3c3c3', fields: [], timestamp: false });
  renderBuilderEmbeds(); renderBuilderPreview();
}

function mbRemoveEmbed(i) { builderState.embeds.splice(i, 1); renderBuilderEmbeds(); renderBuilderPreview(); }
function mbUpdateEmbed(i, field, value) { builderState.embeds[i][field] = value; renderBuilderPreview(); }

function mbAddField(i) {
  if (!builderState.embeds[i].fields) builderState.embeds[i].fields = [];
  if (builderState.embeds[i].fields.length >= 25) { toast('الحد الأقصى 25 حقل', 'error'); return; }
  builderState.embeds[i].fields.push({ name: '', value: '', inline: false });
  renderBuilderEmbeds(); renderBuilderPreview();
}

function mbUpdateField(i, j, field, value) { builderState.embeds[i].fields[j][field] = value; renderBuilderPreview(); }
function mbRemoveField(i, j) { builderState.embeds[i].fields.splice(j, 1); renderBuilderEmbeds(); renderBuilderPreview(); }

function renderBuilderEmbeds() {
  const box = $('mb-embeds-list');
  if (!box) return;
  if (builderState.embeds.length === 0) { box.innerHTML = '<div class="empty" style="padding:14px">لا توجد Embeds</div>'; return; }
  box.innerHTML = builderState.embeds.map((e, i) => `
    <div class="panel" style="background:var(--bg-elev);margin-bottom:10px">
      <div class="panel-header" style="margin-bottom:8px"><div class="panel-title" style="font-size:13px">Embed #${i+1}</div><button class="btn-danger" style="padding:4px 8px;font-size:12px" onclick="mbRemoveEmbed(${i})">✕</button></div>
      <div class="form-row"><label>العنوان</label><input type="text" value="${escapeHtml(e.title||'')}" oninput="mbUpdateEmbed(${i},'title',this.value)"></div>
      <div class="form-row"><label>الوصف</label><textarea rows="3" oninput="mbUpdateEmbed(${i},'description',this.value)">${escapeHtml(e.description||'')}</textarea></div>
      <div class="form-grid">
        <div class="form-row"><label>اللون</label><input type="color" value="${e.color||'#c3c3c3'}" oninput="mbUpdateEmbed(${i},'color',this.value)"></div>
        <div class="form-row"><label>URL</label><input type="url" value="${escapeHtml(e.url||'')}" oninput="mbUpdateEmbed(${i},'url',this.value)"></div>
      </div>
      <div class="form-row"><label>Author name</label><input type="text" value="${escapeHtml(e.author?.name||'')}" oninput="mbUpdateEmbed(${i},'author',{name:this.value})"></div>
      <div class="form-grid">
        <div class="form-row"><label>Thumbnail URL</label><input type="url" value="${escapeHtml(e.thumbnail?.url||'')}" oninput="mbUpdateEmbed(${i},'thumbnail',{url:this.value})"></div>
        <div class="form-row"><label>Image URL</label><input type="url" value="${escapeHtml(e.image?.url||'')}" oninput="mbUpdateEmbed(${i},'image',{url:this.value})"></div>
      </div>
      <div class="form-row"><label>Footer</label><input type="text" value="${escapeHtml(e.footer?.text||'')}" oninput="mbUpdateEmbed(${i},'footer',{text:this.value})"></div>
      <div class="form-row"><label class="switch"><input type="checkbox" ${e.timestamp?'checked':''} onchange="mbUpdateEmbed(${i},'timestamp',this.checked)"><span class="track"></span><span class="label-text">Timestamp</span></label></div>
      <div class="panel-header" style="margin:10px 0 6px"><div style="font-size:12px;color:var(--text-dim)">الحقول</div><button class="btn-secondary" style="padding:3px 8px;font-size:11px" onclick="mbAddField(${i})">+</button></div>
      ${(e.fields||[]).map((f,j)=>`
        <div class="form-grid" style="margin-bottom:6px">
          <input type="text" placeholder="Name" value="${escapeHtml(f.name||'')}" oninput="mbUpdateField(${i},${j},'name',this.value)">
          <input type="text" placeholder="Value" value="${escapeHtml(f.value||'')}" oninput="mbUpdateField(${i},${j},'value',this.value)">
          <label class="switch" style="font-size:12px"><input type="checkbox" ${f.inline?'checked':''} onchange="mbUpdateField(${i},${j},'inline',this.checked)"><span class="track"></span><span class="label-text">inline</span></label>
          <button class="btn-danger" style="padding:4px 8px;font-size:11px" onclick="mbRemoveField(${i},${j})">✕</button>
        </div>`).join('')}
    </div>`).join('');
}

function mbAddButton() {
  if (builderState.buttons.length >= 25) { toast('الحد الأقصى 25 زر', 'error'); return; }
  builderState.buttons.push({ type: 'secondary', label: 'زر', emoji: '', url: '' });
  renderBuilderButtons(); renderBuilderPreview();
}

function mbUpdateButton(i, field, value) { builderState.buttons[i][field] = value; renderBuilderPreview(); }
function mbRemoveButton(i) { builderState.buttons.splice(i, 1); renderBuilderButtons(); renderBuilderPreview(); }

function renderBuilderButtons() {
  const box = $('mb-buttons-list');
  if (!box) return;
  if (builderState.buttons.length === 0) { box.innerHTML = '<div class="empty" style="padding:14px">لا توجد أزرار</div>'; return; }
  box.innerHTML = builderState.buttons.map((b, i) => `
    <div class="form-grid" style="margin-bottom:8px">
      <select onchange="mbUpdateButton(${i},'type',this.value)">
        ${['primary','secondary','success','danger','link'].map(t=>`<option value="${t}" ${b.type===t?'selected':''}>${t}</option>`).join('')}
      </select>
      <input type="text" placeholder="Label" value="${escapeHtml(b.label||'')}" oninput="mbUpdateButton(${i},'label',this.value)">
      <input type="text" placeholder="Emoji" value="${escapeHtml(b.emoji||'')}" oninput="mbUpdateButton(${i},'emoji',this.value)">
      ${b.type === 'link' ? `<input type="url" placeholder="URL" value="${escapeHtml(b.url||'')}" oninput="mbUpdateButton(${i},'url',this.value)">` : ''}
      <button class="btn-danger" style="padding:4px 8px;font-size:11px" onclick="mbRemoveButton(${i})">✕</button>
    </div>`).join('');
}

// ===== PREVIEW & ACTIONS =====
function renderBuilderPreview() {
  const box = $('mb-preview');
  if (!box) return;
  
  if (builderState.mode === 'v2') {
    let html = '';
    
    // ✅ 1. عرض النص العلوي خارج الحاوية
    if (builderState.v2Content) {
      html += `<div style="font-family:Tajawal,sans-serif; color:#dbdee1; font-size:15px; white-space:pre-wrap; margin-bottom:8px;">${escapeHtml(builderState.v2Content)}</div>`;
    }

    // ✅ 2. عرض الحاوية الداخلية
    let borderStyle = `border-left:4px solid ${builderState.v2Color || '#c3c3c3'};`;
    html += `<div style="background:#2b2d31; border-radius:8px; ${borderStyle} padding:12px; display:flex; flex-direction:column; gap:8px;">`;

    for (const c of builderState.v2Components) {
      if (c.type === 'text') {
        html += `<div style="font-family:Tajawal,sans-serif; color:#dbdee1; font-size:15px; white-space:pre-wrap;">${escapeHtml(c.content || ' ')}</div>`;
      } else if (c.type === 'separator') {
        const margin = c.spacing === 'large' ? '16px' : '8px';
        if (c.divider) html += `<div style="height:1px; background:#3f4147; margin:${margin} 0;"></div>`;
        else html += `<div style="height:1px; opacity:0; margin:${margin} 0;"></div>`;
      } else if (c.type === 'section') {
        html += `
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
            <div style="flex:1; font-family:Tajawal,sans-serif; color:#dbdee1; font-size:15px; white-space:pre-wrap;">${escapeHtml(c.content || ' ')}</div>
            ${c.accessoryUrl ? `<img src="${escapeHtml(c.accessoryUrl)}" style="width:64px;height:64px;border-radius:8px;object-fit:cover;">` : ''}
          </div>`;
      } else if (c.type === 'gallery') {
        const urls = (c.imageUrls || '').split(',').map(u=>u.trim()).filter(u=>u.startsWith('http'));
        if (urls.length > 0) {
          html += `<div style="display:grid; grid-template-columns:repeat(${Math.min(urls.length, 3)}, 1fr); gap:4px;">`;
          for (const u of urls.slice(0, 3)) html += `<img src="${escapeHtml(u)}" style="width:100%;border-radius:4px;max-height:150px;object-fit:cover;">`;
          html += `</div>`;
        } else html += `<div style="color:#8e8e8e;font-size:12px;">لا توجد صور صالحة</div>`;
      } else if (c.type === 'link_button') {
        html += `<div style="display:flex; gap:4px; margin-top:4px;">
            <div style="padding:8px 14px; border-radius:4px; background:#4e5058; color:#fff; font-size:13px; font-weight:600; display:flex; align-items:center; gap:6px;">
                ${c.emoji ? escapeHtml(c.emoji) : ''} ${escapeHtml(c.label || '')}
            </div>
        </div>`;
      }
    }
    
    if (builderState.v2Components.length === 0 && !builderState.v2Content) {
      html += '<div style="color:#6e6e6e;text-align:center;padding:20px">أضف عناصر للمعاينة</div>';
    }
    
    html += '</div>';
    box.innerHTML = html;
    return;
  }

  // Classic Preview (لم يتغير)
  const content = builderState.content || '';
  const embeds = builderState.embeds || [];
  const buttons = builderState.buttons || [];
  let html = '<div style="font-family:Tajawal,sans-serif;color:#e6e8eb">';
  if (content) html += `<div style="background:#2a2a2a;padding:14px 16px;border-radius:12px;margin-bottom:12px;white-space:pre-wrap">${escapeHtml(content)}</div>`;
  for (const e of embeds) {
    const borderColor = e.color || '#c3c3c3';
    html += `<div style="background:#2a2a2a;border-right:4px solid ${borderColor};border-radius:8px;padding:14px 16px;margin-bottom:12px">`;
    if (e.author?.name) html += `<div style="font-size:13px;font-weight:600;color:#fff;margin-bottom:6px">${escapeHtml(e.author.name)}</div>`;
    if (e.title) html += `<div style="font-size:16px;font-weight:700;color:#fff;margin-bottom:6px">${escapeHtml(e.title)}</div>`;
    if (e.description) html += `<div style="font-size:14px;color:#dbdee1;margin-bottom:10px;white-space:pre-wrap">${escapeHtml(e.description)}</div>`;
    if (e.fields && e.fields.length > 0) {
      html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">';
      for (const f of e.fields) html += `<div style="${f.inline?'':'grid-column:1/-1'}"><div style="font-size:12px;font-weight:700;color:#fff">${escapeHtml(f.name||'—')}</div><div style="font-size:13px;color:#dbdee1">${escapeHtml(f.value||'—')}</div></div>`;
      html += '</div>';
    }
    if (e.image?.url) html += `<img src="${escapeHtml(e.image.url)}" style="max-width:100%;border-radius:6px;margin-top:8px">`;
    if (e.footer?.text) html += `<div style="font-size:12px;color:#8e8e8e;margin-top:8px">${escapeHtml(e.footer.text)}</div>`;
    html += '</div>';
  }
  if (buttons.length > 0) {
    html += '<div style="display:flex;gap:8px;flex-wrap:wrap">';
    for (const b of buttons) {
      const colors = { primary:'#c3c3c3', secondary:'#4f545c', success:'#22c55e', danger:'#ef4444', link:'#4f545c' };
      html += `<div style="padding:8px 14px;border-radius:6px;background:${colors[b.type]||'#4f545c'};color:#fff;font-size:13px;font-weight:600">${b.emoji?escapeHtml(b.emoji)+' ':''}${escapeHtml(b.label||'')}</div>`;
    }
    html += '</div>';
  }
  if (!content && embeds.length === 0 && buttons.length === 0) html += '<div style="color:#6e6e6e;text-align:center;padding:40px">اكتب شيئًا لتراه هنا</div>';
  html += '</div>';
  box.innerHTML = html;
}

function mbBuildPayload() {
  const allowEveryone = $('mb-allow-everyone')?.checked;
  const payload = {
    mode: builderState.mode,
    allowedMentions: allowEveryone ? { parse: ['everyone', 'roles', 'users'] } : { parse: [] }
  };
  
  if (builderState.mode === 'v2') {
    payload.v2Content = builderState.v2Content || undefined;
    payload.v2Color = builderState.v2Color || undefined;
    payload.v2Components = builderState.v2Components;
    return payload;
  }

  payload.content = builderState.content || undefined;
  payload.embeds = builderState.embeds.length > 0 ? builderState.embeds.map(e => ({
    title: e.title || undefined, description: e.description || undefined,
    url: e.url || undefined, color: e.color || undefined,
    author: e.author?.name ? e.author : undefined,
    thumbnail: e.thumbnail?.url ? e.thumbnail : undefined,
    image: e.image?.url ? e.image : undefined,
    footer: e.footer?.text ? e.footer : undefined,
    timestamp: !!e.timestamp,
    fields: (e.fields || []).filter(f => f.name || f.value),
  })) : undefined;
  payload.buttons = builderState.buttons.length > 0 ? builderState.buttons.filter(b => b.label) : undefined;
  
  return payload;
}

async function mbSend(btn) {
  if (!builderState.channelId) { toast('اختر قناة', 'error'); return; }
  
  // ✅ التحقق من المنشن الجماعي في وضع Components V2
  if (builderState.mode === 'v2') {
    const textToCheck = (builderState.v2Content || '') + ' ' + (builderState.v2Components || []).map(c => c.content || '').join(' ');
    if (textToCheck.includes('@everyone') || textToCheck.includes('@here')) {
      const confirmed = await confirmModal(
        '⚠️ تحذير: منشن جماعي', 
        'الرسالة تحتوي على منشن جماعي (@everyone أو @here). هل أنت متأكد من الإرسال؟ قد يؤدي هذا إلى إزعاج الأعضاء.'
      );
      if (!confirmed) return;
    }
  }

  const payload = mbBuildPayload();
  
  if (builderState.mode === 'v2' && payload.v2Components.length === 0 && !payload.v2Content?.trim()) {
    toast('❌ الرسالة فارغة (V2)', 'error'); return;
  }
  
  if (builderState.mode === 'classic' && !payload.content && (!payload.embeds || payload.embeds.length===0) && (!payload.buttons || payload.buttons.length===0)) {
    toast('❌ الرسالة فارغة (Classic)', 'error'); return;
  }
  
  // التحقق من @everyone في وضع Classic (الزر القديم)
  if (builderState.mode === 'classic' && $('mb-allow-everyone')?.checked) {
    const confirmed = await confirmModal('تأكيد', 'الرسالة تحتوي على @everyone. متأكد؟');
    if (!confirmed) return;
  }

  btn.disabled = true; 
  btn.textContent = '...';
  
  try {
    const res = await api('/api/builder/send', { 
      method: 'POST', 
      body: JSON.stringify({ channelId: builderState.channelId, payload }) 
    });
    
    if (res.ok) {
      toast(`تم الإرسال! ID: ${res.messageId}`, 'success');
    } else {
      toast(res.error || 'فشل الإرسال', 'error');
    }
  } catch (e) { 
    toast(e.message, 'error'); 
  } finally { 
    btn.disabled = false; 
    btn.textContent = '📤 إرسال'; 
  }
}

async function mbSaveDraft() {
  const name = prompt('اسم المسودة:');
  if (!name) return;
  try {
    await api('/api/builder/drafts', { method: 'POST', body: JSON.stringify({ name, payload: mbBuildPayload() }) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function mbLoadDrafts() {
  const list = await api('/api/builder/drafts');
  if (list.length === 0) { toast('لا توجد مسودات', 'info'); return; }
  const pick = prompt('اختر رقم المسودة:\n' + list.map((d,i) => `${i+1}. ${d.name}`).join('\n'));
  if (!pick) return;
  const idx = parseInt(pick, 10) - 1;
  if (!list[idx]) return;
  const full = await api(`/api/builder/drafts/${list[idx].id}`);
  
  builderState.mode = full.payload.mode || 'classic';
  builderState.content = full.payload.content || '';
  builderState.embeds = full.payload.embeds || [];
  builderState.buttons = full.payload.buttons || [];
  builderState.v2Components = full.payload.v2Components || [];
  builderState.v2Content = full.payload.v2Content || '';
  builderState.v2Color = full.payload.v2Color || '#c3c3c3';
  
  pageBuilder();
  toast('تم التحميل', 'success');
}

function mbExportJSON() {
  const blob = new Blob([JSON.stringify(mbBuildPayload(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'bladex-message.json'; a.click();
}

function mbImportJSON() {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = 'application/json';
  input.onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      builderState.mode = payload.mode || 'classic';
      builderState.content = payload.content || '';
      builderState.embeds = payload.embeds || [];
      builderState.buttons = payload.buttons || [];
      builderState.v2Components = payload.v2Components || [];
      builderState.v2Content = payload.v2Content || '';
      builderState.v2Color = payload.v2Color || '#c3c3c3';
      pageBuilder();
      toast('تم الاستيراد', 'success');
    } catch { toast('JSON غير صالح', 'error'); }
  };
  input.click();
}

function mbReset() {
  builderState = { mode: builderState.mode, content: '', embeds: [], buttons: [], v2Components: [], v2Content: '', v2Color: '#c3c3c3', channelId: builderState.channelId };
  pageBuilder();
}

// ============================================================
// Settings
// ============================================================
async function pageSettings() {
  const s = await api('/api/stats');
  const me = await api('/api/me').catch(() => null);
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">⚙️ معلومات النظام</div></div>
      <table class="table">
        <tbody>
          <tr><td>البوت</td><td>${s.botOnline ? '✅ متصل' : '❌ غير متصل'}</td></tr>
          <tr><td>السيرفر</td><td>${escapeHtml(s.guildName || '—')} (<code>${s.guildId}</code>)</td></tr>
          <tr><td>الأعضاء</td><td>${s.memberCount ?? '—'}</td></tr>
          ${me ? `<tr><td>المستخدم</td><td>${escapeHtml(me.username)}</td></tr>
          <tr><td>انتهاء الجلسة</td><td>${me.expiresAt ? formatDate(me.expiresAt) : '—'}</td></tr>` : ''}
        </tbody>
      </table>
    </div>`;
}

// ============================================================
// Shared helpers
// ============================================================
function attachSettingListeners() {
  document.querySelectorAll('[data-setting][data-type="bool"]').forEach((el) => {
    el.addEventListener('change', () => {
      const lbl = el.parentElement.querySelector('.label-text');
      if (lbl) lbl.textContent = el.checked ? 'مفعّل' : 'معطّل';
    });
  });
}

async function saveSettings(btn) {
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = '...';
  try {
    const values = {};
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const k = el.dataset.setting;
      if (el.type === 'checkbox') values[k] = el.checked ? 'true' : 'false';
      else values[k] = el.value;
    });
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ values }) });
    toast('تم الحفظ', 'success');
  } catch (e) { toast(e.message, 'error'); }
  finally { btn.disabled = false; btn.textContent = orig; }
}

// ============================================================
// Robrun Manager
// ============================================================
let robrunCache = null;
let robrunTickTimer = null;
let robrunLiveTimer = null;
let robrunLiveState = null;
let robrunMemberSearchTimer = null;
let robrunMemberResults = [];
let robrunSelectedMember = null;
let robrunPreviewTimer = null;
let robrunAnnouncementEditing = null;
let robrunAnnouncementRows = [];
let robrunInfoImagePages = new Set();

const ROBRUN_STATUS_META = {
  active: { cls: 'success', ar: 'نشط', en: 'Active' },
  expired: { cls: 'danger', ar: 'منتهي', en: 'Expired' },
  ended: { cls: 'warn', ar: 'مغلق يدويًا', en: 'Ended' },
  unavailable: { cls: 'muted', ar: 'غير متاح', en: 'Unavailable' },
};

const ROBRUN_TEXT_META = [
  ['code', 'نص كود السيرفر (يظهر عند Active فقط)', 'server_code, code_emoji'],
  ['members', 'سطر عدد المشاركين', 'joined_count, members_emoji'],
  ['age', 'سطر عمر السيرفر', 'server_age, time_emoji'],
  ['remaining', 'سطر الوقت المتبقي', 'remaining_time, time_emoji'],
  ['status', 'سطر الحالة', 'server_status, status_emoji'],
  ['status_active', 'تسمية الحالة Active', ''],
  ['status_expired', 'تسمية الحالة Expired', ''],
  ['status_ended', 'تسمية الحالة Ended Manually', ''],
  ['status_unavailable', 'تسمية حالة عدم التوفر', ''],
  ['unavailable', 'رسالة عدم توفر سيرفر', 'guild_name, bot_name'],
  ['expired', 'رسالة انتهاء المدة', 'server_code, guild_name'],
  ['ended', 'رسالة الإنهاء اليدوي', 'server_code, guild_name'],
  ['join_success', 'رسالة نجاح الانضمام', 'joined_count, server_code'],
  ['join_already', 'رسالة مسجل مسبقًا', 'joined_count'],
  ['join_expired', 'رسالة رفض: منتهي', ''],
  ['join_unavailable', 'رسالة رفض: لا يوجد سيرفر', ''],
  ['join_full', 'رسالة رفض: مكتمل', 'max_participants'],
  ['join_error', 'رسالة رفض: خطأ', ''],
  ['start_success', 'رسالة بدء السيرفر (Dashboard)', 'server_code'],
  ['end_success', 'رسالة إنهاء السيرفر (Dashboard)', 'server_code'],
  ['restart_success', 'رسالة إعادة التشغيل (Dashboard)', 'server_code'],
  ['add_success', 'رسالة إضافة عضو (Dashboard)', 'joined_count'],
  ['add_duplicate', 'رسالة عضو مكرر', ''],
  ['add_full', 'رسالة اكتمال العدد', 'max_participants'],
  ['remove_success', 'رسالة إزالة عضو', 'joined_count'],
  ['remove_missing', 'رسالة عضو غير موجود', ''],
  ['panel_footer', 'نص فوتر اللوحة', 'bot_name, guild_name'],
  ['no_code', 'بديل عند عدم وجود كود', ''],
  ['unknown_member', 'بديل عند عدم معرفة اسم العضو', ''],
];

const ROBRUN_EMOJI_META = [
  ['title', 'إيموجي العنوان'],
  ['status_active', 'إيموجي Active'],
  ['status_expired', 'إيموجي Expired'],
  ['status_ended', 'إيموجي Ended'],
  ['status_unavailable', 'إيموجي Unavailable'],
  ['members', 'إيموجي عدد المشاركين'],
  ['time', 'إيموجي الوقت'],
  ['code', 'إيموجي الكود'],
  ['join', 'إيموجي زر الانضمام'],
];

function robrunClearTimers() {
  if (robrunTickTimer) { clearInterval(robrunTickTimer); robrunTickTimer = null; }
  if (robrunLiveTimer) { clearInterval(robrunLiveTimer); robrunLiveTimer = null; }
  if (robrunMemberSearchTimer) { clearTimeout(robrunMemberSearchTimer); robrunMemberSearchTimer = null; }
  if (robrunPreviewTimer) { clearTimeout(robrunPreviewTimer); robrunPreviewTimer = null; }
}

function robrunFormatMs(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  const days = Math.floor(safe / 86400000);
  const hours = Math.floor((safe % 86400000) / 3600000);
  return { text: `${days} Days, ${hours} Hours`, days, hours, ms: safe };
}

function robrunSessionTimes(session) {
  if (!session) return { age: '0 Days, 0 Hours', remaining: '0 Days, 0 Hours', remainingMs: 0 };
  const now = Date.now();
  const start = Number(session.started_at) || 0;
  const expires = Number(session.expires_at) || 0;
  const ended = session.ended_at ? Number(session.ended_at) : (session.status === 'active' && now < expires ? now : expires);
  return {
    age: robrunFormatMs(ended - start).text,
    remaining: robrunFormatMs(expires - now).text,
    remainingMs: Math.max(0, expires - now),
  };
}

function robrunEffectiveStatus(session) {
  if (!session) return 'unavailable';
  if (session.status === 'active') return Number(session.expires_at) <= Date.now() ? 'expired' : 'active';
  if (session.status === 'expired') return 'expired';
  if (session.status === 'ended') return 'ended';
  return 'unavailable';
}

function robrunStatusBadge(status) {
  const meta = ROBRUN_STATUS_META[status] || ROBRUN_STATUS_META.unavailable;
  return `<span class="badge ${meta.cls}">${meta.en} · ${meta.ar}</span>`;
}

function robrunStatusLabel(settings, status) {
  const value = settings?.texts?.[`status_${status}`];
  if (value) return value;
  return (ROBRUN_STATUS_META[status] || ROBRUN_STATUS_META.unavailable).en;
}

function robrunEmojiToken(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const m = value.match(/^<a?:([A-Za-z0-9_~]+):(\d{17,20})>$/);
  if (m) {
    return `<img class="rb-emoji" src="https://cdn.discordapp.com/emojis/${m[2]}.${value.startsWith('<a:') ? 'gif' : 'png'}" alt="${escapeHtml(m[1])}">`;
  }
  if (/^\d{17,20}$/.test(value)) {
    const found = (robrunCache?.guildEmojis || []).find((e) => e.id === value);
    if (found) return `<img class="rb-emoji" src="${found.url}" alt="${escapeHtml(found.name)}">`;
    return '';
  }
  return escapeHtml(value);
}

function robrunMd(text) {
  const tokens = [];
  let out = String(text == null ? '' : text).replace(/<a?:[A-Za-z0-9_~]+:\d{17,20}>/g, (match) => {
    tokens.push(robrunEmojiToken(match));
    return `\u0000${tokens.length - 1}\u0000`;
  });
  out = escapeHtml(out);
  out = out.replace(/```([\s\S]*?)```/g, (_m, code) => `<pre class="rb-code">${code}</pre>`);
  out = out.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  out = out.replace(/\n/g, '<br>');
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, i) => tokens[Number(i)] || '');
  return out;
}

function robrunRenderTemplate(template, vars) {
  return String(template == null ? '' : template).replace(/\{(\w+)\}/g, (_m, key) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return '';
    const value = vars[key];
    if (value === undefined || value === null) return '';
    return String(value);
  });
}

function robrunChannelOptions(selectedId) {
  const channels = (discordChannels || []).filter((c) => c.type === 0 || c.type === 5);
  if (channels.length === 0) return '<option value="">— لا توجد قنوات نصية —</option>';
  return channels.map((c) => `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('');
}

function robrunStartTicker() {
  if (robrunTickTimer) clearInterval(robrunTickTimer);
  robrunTickTimer = setInterval(() => {
    const session = robrunCache?.state?.currentSession;
    const ageEl = document.getElementById('rb-age');
    const remEl = document.getElementById('rb-remaining');
    // Only stop the ticker here — the live poll must keep running so a
    // server started elsewhere still appears without a manual refresh.
    if (!ageEl && !remEl) {
      if (robrunTickTimer) { clearInterval(robrunTickTimer); robrunTickTimer = null; }
      return;
    }
    if (!session) return;
    const times = robrunSessionTimes(session);
    if (ageEl) ageEl.textContent = times.age;
    if (remEl) remEl.textContent = times.remaining;
    const pill = document.getElementById('rb-status-pill');
    if (pill && robrunEffectiveStatus(session) === 'expired' && session.status === 'active') {
      pill.className = 'badge danger';
      pill.textContent = 'Expired · منتهي';
    }
  }, 1000);
}

function robrunStartLivePoll(handler) {
  if (robrunLiveTimer) clearInterval(robrunLiveTimer);
  robrunLiveTimer = setInterval(() => {
    handler().catch((e) => console.warn('[Robrun] live poll failed:', e.message));
  }, 3000);
}

function robrunSetText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

/**
 * Polls the lightweight live endpoint and patches the manager page in place.
 * A full re-render only happens when the session itself or its effective
 * status changes (start/end/restart/expiry), so typing is never disturbed
 * by ordinary count/time updates.
 */
async function robrunPollManager() {
  if (!document.getElementById('rb-manager-page')) { robrunClearTimers(); return; }
  const live = await api('/api/robrun/live');
  const prev = robrunLiveState;
  const sessionId = live.session ? live.session.id : null;
  const structChanged = !prev
    || prev.sessionId !== sessionId
    || prev.status !== live.status
    || prev.hasSession !== !!live.session
    || prev.channelId !== live.channelId
    || prev.panelUrl !== live.panelUrl;

  if (structChanged) {
    await pageRobrun();
    return;
  }

  robrunLiveState = {
    sessionId,
    status: live.status,
    hasSession: !!live.session,
    joinedCount: live.joinedCount,
    channelId: live.channelId,
    panelUrl: live.panelUrl,
  };

  if (robrunCache?.state) {
    robrunCache.state.joinedCount = live.joinedCount;
    robrunCache.state.status = live.status;
    if (robrunCache.state.currentSession && live.session) {
      Object.assign(robrunCache.state.currentSession, live.session);
    }
  }

  robrunSetText('rb-joined-count', String(live.joinedCount));
  robrunSetText('rb-age', live.age);
  robrunSetText('rb-remaining', live.remaining);
  robrunSetText('rb-status-label', live.statusText);
  robrunSetText('rb-code-value', live.serverCode || '—');
  const participantsBtn = document.getElementById('rb-participants-btn');
  if (participantsBtn) participantsBtn.textContent = `👥 Participants (${live.joinedCount})`;
}

async function pageRobrun() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل Robrun Manager...</div>';
  const data = await api('/api/robrun/state');
  robrunCache = data;
  const state = data.state;
  const settings = state.settings;
  const session = state.currentSession;
  const status = state.status;
  const times = session ? robrunSessionTimes(session) : { age: '0 Days, 0 Hours', remaining: '0 Days, 0 Hours' };
  const channelKnown = !!(settings.channel_id && data.channelValidation?.ok);
  const channelWarning = settings.channel_id && !data.channelValidation?.ok
    ? `<div class="panel-desc" style="color:var(--warning)">⚠️ ${escapeHtml(data.channelValidation?.error || 'قناة اللوحة غير صالحة')}</div>`
    : '';

  const sessionCards = session ? `
    <div class="grid">
      <div class="card"><div class="label">📡 الحالة</div><div class="value" style="font-size:18px"><span id="rb-status-pill">${robrunStatusBadge(status)}</span></div><div class="sub" id="rb-status-label">${escapeHtml(robrunStatusLabel(settings, status))}</div></div>
      <div class="card"><div class="label">🔑 كود السيرفر</div><div class="value" id="rb-code-value" style="font-size:16px;font-family:monospace">${escapeHtml(session.server_code || settings.server_code || '—')}</div><div class="sub">Session #${session.id}</div></div>
      <div class="card"><div class="label">👥 المشاركون</div><div class="value" id="rb-joined-count">${state.joinedCount}</div><div class="sub">${settings.max_participants > 0 ? `الحد الأقصى: ${settings.max_participants}` : 'بلا حد أقصى'}</div></div>
      <div class="card"><div class="label">⏳ عمر السيرفر</div><div class="value" id="rb-age" style="font-size:18px">${escapeHtml(times.age)}</div></div>
      <div class="card"><div class="label">⌛ المتبقي</div><div class="value" id="rb-remaining" style="font-size:18px">${escapeHtml(times.remaining)}</div></div>
      <div class="card"><div class="label">📁 القناة</div><div class="value" style="font-size:16px">${settings.channel_id ? escapeHtml(channelName(settings.channel_id)) : '—'}</div><div class="sub">${escapeHtml(settings.channel_id || '')}</div></div>
      <div class="card"><div class="label">🚀 بدأ في</div><div class="value" style="font-size:14px">${formatDate(session.started_at)}</div></div>
      <div class="card"><div class="label">🏁 ينتهي في</div><div class="value" style="font-size:14px">${formatDate(session.expires_at)}</div></div>
      <div class="card"><div class="label">⏱️ مدة الجلسة</div><div class="value" style="font-size:16px">${robrunFormatMs(session.duration_ms || (session.expires_at - session.started_at)).text}</div></div>
    </div>` : `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎯 لا يوجد سيرفر متاح حاليًا</div></div>
      <div class="panel-desc">No Server Available — ابدأ سيرفر Robrun جديدًا من الزر أدناه. سيبدأ العداد من الصفر ويستمر 7 أيام كاملة.</div>
      <div class="btn-row">
        <button class="btn-primary" ${channelKnown ? '' : 'disabled'} onclick="robrunStartServer()">▶️ Start Server</button>
        <button class="btn-secondary" onclick="navigate('robrun-customize')">🎨 تخصيص اللوحة أولًا</button>
      </div>
    </div>`;

  contentArea.innerHTML = `
    <div class="panel" id="rb-manager-page">
      <div class="panel-header">
        <div class="panel-title">🎯 Robrun Manager</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-secondary" onclick="navigate('robrun')">🔄 تحديث</button>
        </div>
      </div>
      <div class="panel-desc">
        تحكم كامل في سيرفر Robrun: بدء/إنهاء/إعادة تشغيل، مدة قابلة للتخصيص (الافتراضي 7 أيام)، لوحة Discord دائمة واحدة، وتسجيل مشاركين حقيقي في Turso.
      </div>
      ${channelWarning}
      ${!settings.channel_id ? '<div class="panel-desc" style="color:var(--warning)">⚠️ اختر قناة اللوحة أولًا قبل بدء السيرفر.</div>' : ''}
      <div class="btn-row">
        ${status === 'active' ? `
          <button class="btn-danger" onclick="robrunEndServer()">⏹️ End Server</button>
          <button class="btn-secondary" onclick="robrunRestartServer()">🔄 Restart Server</button>
        ` : `
          <button class="btn-primary" ${channelKnown ? '' : 'disabled'} onclick="robrunStartServer()">▶️ Start Server</button>
          <button class="btn-secondary" ${channelKnown ? '' : 'disabled'} onclick="robrunRestartServer()">🔄 Start New Cycle</button>
        `}
        <button class="btn-secondary" ${session ? '' : 'disabled'} onclick="robrunRefreshPanel()">📡 Refresh Discord Panel</button>
        ${state.panelUrl ? `<a class="btn-secondary" href="${escapeHtml(state.panelUrl)}" target="_blank" rel="noopener">↗️ فتح اللوحة في Discord</a>` : ''}
        <button class="btn-secondary" onclick="navigate('robrun-customize')">🎨 Customization</button>
        <button class="btn-secondary" onclick="navigate('robrun-features')">🧩 Features</button>
        <button class="btn-secondary" onclick="navigate('robrun-announcements')">📣 Announcements</button>
        <button class="btn-secondary" id="rb-participants-btn" onclick="navigate('robrun-participants')">👥 Participants (${state.joinedCount})</button>
        <button class="btn-secondary" onclick="navigate('robrun-history')">🕘 Session History</button>
      </div>
    </div>

    ${sessionCards}

    <div class="panel">
      <div class="panel-header"><div class="panel-title">⚙️ إدارة سريعة</div></div>
      <div class="form-grid">
        <div class="form-row">
          <label>Server Duration — مدة الجلسة الجديدة</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input id="rb-duration-days" type="number" min="0" max="365" value="7" style="width:110px"> يوم
            <input id="rb-duration-hours" type="number" min="0" max="23" value="0" style="width:110px"> ساعة
            <select id="rb-duration-preset" onchange="robrunApplyDurationPreset(this.value)" style="width:170px">
              <option value="7:0">7 Days (Default)</option>
              <option value="3:0">3 Days</option>
              <option value="10:0">10 Days</option>
              <option value="14:0">14 Days</option>
              <option value="">Custom</option>
            </select>
          </div>
          <span class="hint">الافتراضي 7 أيام. تُحفظ started_at وexpires_at وduration_ms في Turso ولا تتأثر بإعادة تشغيل البوت.</span>
        </div>
        <div class="form-row">
          <label>Server Age — ابدأ بعمر مخصص (يدويًا)</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input id="rb-age-days" type="number" min="0" max="365" value="0" style="width:110px"> يوم
            <input id="rb-age-hours" type="number" min="0" max="23" value="0" style="width:110px"> ساعة
            <button class="btn-primary" ${channelKnown ? '' : 'disabled'} onclick="robrunStartServerWithAge()">▶️ Start / Restart with Custom Age</button>
          </div>
          <span class="hint">مثال: مدة 7 أيام + عمر 3 أيام ← يبدأ العداد من 3 أيام ويتبقى 4 أيام. يجب أن يكون العمر أقل من المدة.</span>
        </div>
        <div class="form-row">
          <label>قناة لوحة Robrun</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <select id="rb-channel-select" style="flex:1;min-width:220px">${robrunChannelOptions(settings.channel_id)}</select>
            <button class="btn-primary" onclick="robrunChangeChannel()">💾 حفظ القناة</button>
          </div>
          <span class="hint">عند تغيير القناة تُنشر لوحة جديدة هناك وتُحذف لوحة Robrun القديمة فقط — بدون حذف أي رسائل أخرى.</span>
        </div>
        <div class="form-row">
          <label>كود السيرفر</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="rb-code-input" value="${escapeHtml(settings.server_code || '')}" maxlength="100" placeholder="مثال: Test" style="flex:1;min-width:220px">
            <button class="btn-primary" onclick="robrunSaveCode()">💾 حفظ الكود</button>
          </div>
          <span class="hint">يتحدّث كود Session النشطة ولوحة Discord فورًا. اتركه فارغًا لإخفاء الكود.</span>
        </div>
        <div class="form-row">
          <label>حالة اللوحة</label>
          <div class="hint">${robrunStatusBadge(status)} ${session ? `— Session #${session.id}` : '— لا توجد جلسة'}</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🧪 أداة اختبار إدارية</div></div>
      <div class="panel-desc">محاكاة انقضاء 7 أيام فورًا للجلسة النشطة (لتغيير حالتها إلى Expired واختبار تعطيل Join). هذه العملية حقيقية وتُحفظ في Turso.</div>
      <div class="btn-row">
        <button class="btn-secondary" ${status === 'active' ? '' : 'disabled'} onclick="robrunTestExpire()">⏱️ Simulate 7-Day Expiry</button>
      </div>
    </div>`;

  robrunStartTicker();
  robrunLiveState = {
    sessionId: session ? session.id : null,
    status,
    hasSession: !!session,
    joinedCount: state.joinedCount,
    channelId: settings.channel_id,
    panelUrl: state.panelUrl,
  };
  robrunStartLivePoll(robrunPollManager);
}

function robrunApplyDurationPreset(value) {
  if (!value) return;
  const [days, hours] = value.split(':');
  const d = document.getElementById('rb-duration-days');
  const h = document.getElementById('rb-duration-hours');
  if (d) d.value = days;
  if (h) h.value = hours || '0';
}

function robrunDurationBody() {
  return {
    durationDays: Number(document.getElementById('rb-duration-days')?.value || 0),
    durationHours: Number(document.getElementById('rb-duration-hours')?.value || 0),
  };
}

async function robrunStartServer() {
  try {
    await api('/api/robrun/server/start', { method: 'POST', body: JSON.stringify(robrunDurationBody()) });
    toast('تم بدء سيرفر Robrun', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

function robrunAgeBody() {
  return {
    ageDays: Number(document.getElementById('rb-age-days')?.value || 0),
    ageHours: Number(document.getElementById('rb-age-hours')?.value || 0),
  };
}

async function robrunStartServerWithAge() {
  const active = robrunCache?.state?.status === 'active';
  const endpoint = active ? '/api/robrun/server/restart' : '/api/robrun/server/start';
  try {
    await api(endpoint, {
      method: 'POST',
      body: JSON.stringify({ ...robrunDurationBody(), ...robrunAgeBody() }),
    });
    toast(active ? 'تم بدء دورة جديدة بعمر مخصص' : 'تم بدء سيرفر بعمر مخصص', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunEndServer() {
  if (!(await confirmModal('إنهاء Robrun', 'سيتم إغلاق الجلسة الحالية ومنع تسجيل أعضاء جدد، مع الاحتفاظ بكل المشاركين والسجل. هل تريد المتابعة؟'))) return;
  try {
    await api('/api/robrun/server/end', { method: 'POST', body: JSON.stringify({}) });
    toast('تم إنهاء السيرفر', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunRestartServer() {
  if (!(await confirmModal('إعادة تشغيل Robrun', 'سيتم إنهاء الجلسة الحالية (مع حفظ سجلها) وبدء دورة جديدة من الصفر لمدة 7 أيام. هل تريد المتابعة؟'))) return;
  try {
    await api('/api/robrun/server/restart', { method: 'POST', body: JSON.stringify(robrunDurationBody()) });
    toast('تم بدء دورة جديدة', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunRefreshPanel() {
  try {
    await api('/api/robrun/panel/refresh', { method: 'POST', body: JSON.stringify({}) });
    toast('تم تحديث لوحة Discord', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunSaveCode() {
  const input = document.getElementById('rb-code-input');
  try {
    const res = await api('/api/robrun/code', { method: 'POST', body: JSON.stringify({ code: input?.value || '' }) });
    toast(res.panelUpdated ? 'تم حفظ الكود وتحديث اللوحة' : 'تم حفظ الكود', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunChangeChannel() {
  const select = document.getElementById('rb-channel-select');
  const channelId = select?.value || '';
  if (!channelId) { toast('اختر قناة أولًا', 'error'); return; }
  try {
    await api('/api/robrun/panel/channel', { method: 'POST', body: JSON.stringify({ channelId }) });
    toast('تم حفظ القناة ونقل اللوحة', 'success');
    await loadDiscordData();
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunTestExpire() {
  if (!(await confirmModal('محاكاة الانتهاء', 'سيتم تعيين expires_at إلى الماضي فورًا وتتحول الجلسة إلى Expired. هل تريد المتابعة؟'))) return;
  try {
    await api('/api/robrun/test/expire', { method: 'POST', body: JSON.stringify({ confirm: true }) });
    toast('تم محاكاة انتهاء المدة', 'success');
    navigate('robrun');
  } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------
// Robrun Customization
// ------------------------------------------------------------
async function pageRobrunCustomize() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل التخصيصات...</div>';
  const data = await api('/api/robrun/state');
  robrunCache = data;
  const state = data.state;
  const settings = state.settings;
  const imageSrc = settings.image_url || (settings.has_image ? `/api/robrun/image?t=${Date.now()}` : '');
  const variables = (data.variables || []).map((v) => `<code>{${v.key}}</code>`).join(' ');

  const textRows = ROBRUN_TEXT_META.filter(([key]) => key in settings.texts).map(([key, label, vars]) => `
    <tr>
      <td style="font-size:12px">${escapeHtml(label)}<br><code style="font-size:10px;color:#8e8e8e">${key}</code></td>
      <td style="min-width:340px">
        <textarea data-rb-text="${key}" rows="2" style="width:100%;font-family:monospace" oninput="robrunPreviewFromForm()">${escapeHtml(settings.texts[key] || '')}</textarea>
        <div class="rb-var-hint">${vars ? vars.split(',').map((v) => `<code>{${v.trim()}}</code>`).join(' ') : '—'}</div>
      </td>
    </tr>`).join('');

  const emojiRows = ROBRUN_EMOJI_META.filter(([key]) => key in settings.emojis).map(([key, label]) => `
    <div class="form-row">
      <label>${escapeHtml(label)} <code style="font-size:10px">{${key}}</code></label>
      <div style="display:flex;gap:8px;align-items:center">
        <input data-rb-emoji="${key}" value="${escapeHtml(settings.emojis[key] || '')}" maxlength="100" oninput="robrunPreviewFromForm()" style="flex:1">
        <span class="rb-emoji-preview" data-rb-emoji-preview="${key}"></span>
      </div>
    </div>`).join('');

  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🎨 Robrun Customization</div>
        <div class="btn-row" style="margin:0"><button class="btn-primary" onclick="robrunSaveSettings(this)">💾 Save All</button></div>
      </div>
      <div class="panel-desc">كل النصوص والإيموجيات قابلة للتعديل. المتغيرات المتاحة: ${variables}</div>
    </div>

    <div class="rb-custom-layout">
      <div>
        <div class="panel">
          <div class="panel-header"><div class="panel-title">🪧 الهيدر والوصف</div></div>
          <div class="form-grid">
            <div class="form-row"><label>عنوان Robrun</label><input id="rb-title" value="${escapeHtml(settings.title)}" maxlength="200" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>إيموجي العنوان (Unicode / ID / &lt;:name:id&gt;)</label><input id="rb-title-emoji" value="${escapeHtml(settings.title_emoji)}" maxlength="100" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>الوصف</label><textarea id="rb-description" rows="3" oninput="robrunPreviewFromForm()">${escapeHtml(settings.description)}</textarea></div>
            <div class="form-row"><label>فوتر اللوحة</label><input id="rb-footer" value="${escapeHtml(settings.footer_text)}" maxlength="1000" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>كود السيرفر</label><input id="rb-code" value="${escapeHtml(settings.server_code)}" maxlength="100" oninput="robrunPreviewFromForm()"><span class="hint">يُعرض داخل code block عند الحالة Active. لا تضع Tokens هنا.</span></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><div class="panel-title">🖼️ الصورة</div></div>
          <div class="form-grid">
            <div class="form-row"><label>رابط صورة مباشر (PNG/JPG/WEBP)</label><input id="rb-image-url" value="${escapeHtml(settings.image_url || '')}" placeholder="https://..." oninput="robrunUpdateImagePreview(); robrunPreviewFromForm()"></div>
            <div class="form-row">
              <label>أو ارفع صورة من الجهاز (≤ 4MB)</label>
              <input id="rb-image-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange="robrunUploadImage(this)">
              <span class="hint">تُحفظ الصورة داخل Turso وتُرفق فعليًا في رسالة Discord، لذلك تبقى بعد إعادة نشر البوت.</span>
            </div>
            <div class="form-row">
              <label>معاينة الصورة</label>
              <div class="rb-image-preview-box"><img id="rb-image-preview" src="${escapeHtml(imageSrc)}" alt="Robrun image" style="${imageSrc ? '' : 'display:none'}"></div>
              <div class="btn-row">
                <button class="btn-danger-ghost" onclick="robrunRemoveImage()">🗑️ إزالة الصورة</button>
              </div>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><div class="panel-title">🔘 زر الانضمام</div></div>
          <div class="form-grid">
            <div class="form-row"><label>نص الزر</label><input id="rb-button-label" value="${escapeHtml(settings.button_label)}" maxlength="80" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>إيموجي الزر</label><input id="rb-button-emoji" value="${escapeHtml(settings.button_emoji)}" maxlength="100" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>نمط الزر</label><select id="rb-button-style" onchange="robrunPreviewFromForm()">
              ${(data.buttonStyles || ['Primary']).map((s) => `<option value="${s}" ${settings.button_style === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select></div>
            <div class="form-row"><label>نص الزر عند عدم التوفر/الانتهاء</label><input id="rb-button-inactive-label" value="${escapeHtml(settings.button_inactive_label)}" maxlength="80" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>إيموجي الزر غير النشط</label><input id="rb-button-inactive-emoji" value="${escapeHtml(settings.button_inactive_emoji)}" maxlength="100" oninput="robrunPreviewFromForm()"></div>
            <div class="form-row"><label>الحد الأقصى للمشاركين (0 = بلا حد)</label><input id="rb-max-participants" type="number" min="0" max="100000" value="${settings.max_participants}" oninput="robrunPreviewFromForm()"></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><div class="panel-title">🔣 الإيموجيات</div></div>
          <div class="form-grid">${emojiRows}</div>
        </div>

        <div class="panel">
          <div class="panel-header"><div class="panel-title">📝 النصوص</div></div>
          <div style="overflow:auto"><table class="table"><thead><tr><th>الحقل</th><th>القيمة (تدعم المتغيرات)</th></tr></thead><tbody>${textRows}</tbody></table></div>
        </div>

        <div class="panel">
          <div class="btn-row" style="margin:0"><button class="btn-primary" onclick="robrunSaveSettings(this)">💾 Save All Settings</button></div>
        </div>
      </div>

      <div class="rb-preview-column">
        <div class="panel">
          <div class="panel-header"><div class="panel-title">👁️ Live Preview</div></div>
          <div class="rb-preview-toolbar">
            <label>حالة المعاينة:</label>
            <select id="rb-preview-mode" onchange="robrunPreviewFromForm()">
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="ended">Ended Manually</option>
              <option value="unavailable">Unavailable</option>
            </select>
          </div>
          <div id="rb-preview-body" class="rb-preview"></div>
          <div class="hint">المعاينة تستخدم بيانات تجريبية ولا ترسل أي رسالة إلى Discord.</div>
        </div>
      </div>
    </div>`;

  ROBRUN_EMOJI_META.forEach(([key]) => robrunUpdateEmojiPreview(key));
  robrunPreviewFromForm();
}

function robrunUpdateImagePreview() {
  const input = document.getElementById('rb-image-url');
  const img = document.getElementById('rb-image-preview');
  if (!img) return;
  const hasUpload = !!robrunCache?.state?.settings?.has_image;
  const src = (input?.value || '').trim() || (hasUpload ? `/api/robrun/image?t=${Date.now()}` : '');
  if (src) { img.src = src; img.style.display = ''; }
  else { img.removeAttribute('src'); img.style.display = 'none'; }
}

function robrunUpdateEmojiPreview(key) {
  const input = document.querySelector(`[data-rb-emoji="${key}"]`);
  const target = document.querySelector(`[data-rb-emoji-preview="${key}"]`);
  if (!target) return;
  target.innerHTML = robrunEmojiToken(input?.value || '');
}

function robrunFormValue(id, fallback) {
  const el = document.getElementById(id);
  return el ? el.value : (fallback ?? '');
}

function robrunPreviewFromForm() {
  const box = document.getElementById('rb-preview-body');
  if (!box) return;
  const status = robrunFormValue('rb-preview-mode', 'active') || 'active';
  const texts = {};
  document.querySelectorAll('[data-rb-text]').forEach((el) => { texts[el.getAttribute('data-rb-text')] = el.value; });
  const emojis = {};
  document.querySelectorAll('[data-rb-emoji]').forEach((el) => { emojis[el.getAttribute('data-rb-emoji')] = el.value; });

  const title = robrunFormValue('rb-title', 'Robrun') || 'Robrun';
  const code = (robrunFormValue('rb-code', '') || '').trim();
  const description = robrunFormValue('rb-description', '');
  const footer = robrunFormValue('rb-footer', '');
  const buttonLabel = robrunFormValue('rb-button-label', 'Join Server') || 'Join Server';
  const buttonEmoji = robrunFormValue('rb-button-emoji', '');
  const inactiveLabel = robrunFormValue('rb-button-inactive-label', 'Join Server') || 'Join Server';
  const inactiveEmoji = robrunFormValue('rb-button-inactive-emoji', '');
  const imageUrl = (robrunFormValue('rb-image-url', '') || '').trim();
  const hasUpload = !!robrunCache?.state?.settings?.has_image;

  const statusEmoji = emojis[`status_${status}`] || '';
  const vars = {
    server_code: code || 'Test',
    joined_count: 12,
    server_age: '3 Days, 12 Hours',
    remaining_time: status === 'active' ? '3 Days, 12 Hours' : '0 Days, 0 Hours',
    started_at: '2026-12-06 12:00 UTC',
    expires_at: '2026-12-13 12:00 UTC',
    server_status: texts[`status_${status}`] || (ROBRUN_STATUS_META[status] || ROBRUN_STATUS_META.unavailable).en,
    status_emoji: statusEmoji,
    members_emoji: emojis.members || '',
    time_emoji: emojis.time || '',
    code_emoji: emojis.code || '',
    title,
    guild_name: 'Blade X',
    bot_name: 'Blade X',
    max_participants: robrunFormValue('rb-max-participants', '0') || '0',
    session_id: 1,
    age_days: 3,
    age_hours: 12,
    remaining_days: 3,
    remaining_hours: 12,
  };

  if (status !== 'active') {
    box.innerHTML = `
      <div class="rb-container rb-accent-inactive">
        <div class="rb-line">🔴 <b>Server Status:</b> Currently no server</div>
      </div>`;
    return;
  }

  const lines = [];
  if (status === 'active' && code) {
    const line = robrunRenderTemplate(texts.code || '', vars);
    if (line) lines.push(line);
  }
  if (status !== 'unavailable') {
    ['members', 'age', 'remaining', 'status'].forEach((key) => {
      const line = robrunRenderTemplate(texts[key] || '', vars);
      if (line) lines.push(line);
    });
  } else {
    const statusLine = robrunRenderTemplate(texts.status || '', vars);
    if (statusLine) lines.push(statusLine);
    const unavailable = robrunRenderTemplate(texts.unavailable || '', vars);
    if (unavailable) lines.push(unavailable);
  }
  if (status === 'expired') {
    const expired = robrunRenderTemplate(texts.expired || '', vars);
    if (expired) lines.push(expired);
  } else if (status === 'ended') {
    const ended = robrunRenderTemplate(texts.ended || '', vars);
    if (ended) lines.push(ended);
  }

  const titleEmoji = robrunEmojiToken(robrunFormValue('rb-title-emoji', ''));
  const imageSrc = imageUrl || (hasUpload ? `/api/robrun/image?t=${Date.now()}` : '');
  const active = status === 'active';
  const accent = active ? 'active' : (status === 'unavailable' ? 'unavailable' : 'inactive');
  const btnEmoji = robrunEmojiToken(active ? buttonEmoji : inactiveEmoji);
  const footerText = robrunRenderTemplate(footer || texts.panel_footer || '', vars);

  box.innerHTML = `
    <div class="rb-container rb-accent-${accent}">
      <div class="rb-heading">${titleEmoji ? titleEmoji + ' ' : ''}${escapeHtml(title)}</div>
      ${description ? `<div class="rb-desc">${robrunMd(robrunRenderTemplate(description, vars))}</div>` : ''}
      ${imageSrc ? `<img class="rb-image" src="${escapeHtml(imageSrc)}" alt="Robrun">` : ''}
      <div class="rb-divider"></div>
      <div class="rb-details">${lines.map((l) => `<div class="rb-line">${robrunMd(l)}</div>`).join('')}</div>
      <div class="rb-divider"></div>
      <div class="rb-button ${active ? '' : 'disabled'}">${btnEmoji ? btnEmoji + ' ' : ''}${escapeHtml(active ? buttonLabel : inactiveLabel)}</div>
      ${footerText ? `<div class="rb-footer">${robrunMd(footerText)}</div>` : ''}
    </div>`;
}

async function robrunSaveSettings(btn) {
  const orig = btn.textContent;
  btn.disabled = true; btn.textContent = 'جارٍ الحفظ...';
  try {
    const texts = {};
    document.querySelectorAll('[data-rb-text]').forEach((el) => { texts[el.getAttribute('data-rb-text')] = el.value; });
    const emojis = {};
    document.querySelectorAll('[data-rb-emoji]').forEach((el) => { emojis[el.getAttribute('data-rb-emoji')] = el.value; });

    const body = {
      title: robrunFormValue('rb-title'),
      title_emoji: robrunFormValue('rb-title-emoji'),
      description: robrunFormValue('rb-description'),
      footer_text: robrunFormValue('rb-footer'),
      server_code: robrunFormValue('rb-code'),
      image_url: robrunFormValue('rb-image-url'),
      button_label: robrunFormValue('rb-button-label'),
      button_emoji: robrunFormValue('rb-button-emoji'),
      button_style: robrunFormValue('rb-button-style'),
      button_inactive_label: robrunFormValue('rb-button-inactive-label'),
      button_inactive_emoji: robrunFormValue('rb-button-inactive-emoji'),
      max_participants: Number(robrunFormValue('rb-max-participants', '0')) || 0,
      texts,
      emojis,
    };
    const res = await api('/api/robrun/settings', { method: 'PUT', body: JSON.stringify(body) });
    toast(res.panelError ? `تم الحفظ، لكن تحديث اللوحة فشل: ${res.panelError}` : 'تم حفظ كل الإعدادات', res.panelError ? 'error' : 'success');
    await loadDiscordData();
    navigate('robrun-customize');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false; btn.textContent = orig;
  }
}

async function robrunUploadImage(input) {
  const file = input?.files && input.files[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) { toast('حجم الصورة أكبر من 4MB', 'error'); return; }
  try {
    const res = await fetch('/api/robrun/image', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    toast('تم رفع الصورة وحفظها', 'success');
    navigate('robrun-customize');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunRemoveImage() {
  if (!(await confirmModal('إزالة الصورة', 'هل تريد إزالة صورة Robrun الحالية؟'))) return;
  try {
    await api('/api/robrun/image', { method: 'DELETE' });
    toast('تمت إزالة الصورة', 'success');
    navigate('robrun-customize');
  } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------
// Robrun Participants
// ------------------------------------------------------------
async function pageRobrunParticipants() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل المشاركين...</div>';
  const [data, participantsData] = await Promise.all([
    api('/api/robrun/state'),
    api('/api/robrun/participants'),
  ]);
  robrunCache = data;
  const state = data.state;
  const session = participantsData.session || state.currentSession;
  const participants = participantsData.participants || [];
  const active = state.status === 'active';

  contentArea.innerHTML = `
    <div class="panel" id="rb-participants-page">
      <div class="panel-header">
        <div class="panel-title">👥 Participants Management</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-secondary" onclick="navigate('robrun-participants')">🔄 تحديث</button>
          <button class="btn-secondary" onclick="navigate('robrun')">🎯 Robrun Manager</button>
        </div>
      </div>
      <div class="panel-desc">
        ${session ? `الجلسة #${session.id} · ${robrunStatusBadge(robrunEffectiveStatus(session))} · العدد الحقيقي: <b>${participants.length}</b>` : 'لا توجد جلسة حالية.'}
      </div>
      ${!active ? '<div class="panel-desc" style="color:var(--warning)">⚠️ الجلسة غير نشطة — لا يمكن إضافة أعضاء جدد، لكن يمكن عرض السجل.</div>' : ''}

      <div class="form-grid">
        <div class="form-row">
          <label>Add Participant — ابحث عن عضو أو الصق User ID</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <input id="rb-member-search" placeholder="اسم العضو أو User ID" style="flex:1;min-width:240px" ${active ? '' : 'disabled'} oninput="robrunSearchMembers(this.value)">
            <button class="btn-primary" ${active ? '' : 'disabled'} onclick="robrunAddParticipant()">➕ Add Participant</button>
          </div>
          <div id="rb-member-results" class="rb-member-results"></div>
          <div id="rb-selected-member" class="rb-selected-member"></div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 قائمة المشاركين</div></div>
      ${participants.length === 0
        ? '<div class="empty">لا يوجد مشاركون في هذه الجلسة بعد.</div>'
        : `<table class="table"><thead><tr><th>العضو</th><th>Username</th><th>User ID</th><th>تاريخ الانضمام</th><th>المصدر</th><th>الحالة</th><th></th></tr></thead><tbody>
          ${participants.map((p) => `<tr>
            <td style="display:flex;align-items:center;gap:8px">
              ${p.avatar_url ? `<img src="${escapeHtml(p.avatar_url)}" alt="" style="width:28px;height:28px;border-radius:50%">` : '<span class="rb-avatar-fallback">👤</span>'}
              <span>${escapeHtml(p.display_name || p.username || p.user_id)}</span>
            </td>
            <td>${p.username ? '@' + escapeHtml(p.username) : '—'}</td>
            <td><code>${escapeHtml(p.user_id)}</code></td>
            <td>${formatDate(p.joined_at)}</td>
            <td><span class="badge ${p.registration_source === 'dashboard' ? 'info' : 'success'}">${p.registration_source === 'dashboard' ? 'Dashboard' : 'Join'}</span></td>
            <td>${p.currently_in_guild === false ? '<span class="badge muted">غادر السيرفر</span>' : '<span class="badge success">مسجل</span>'}</td>
            <td><button class="btn-danger-ghost" onclick="robrunRemoveParticipant('${escapeHtml(p.user_id)}')">إزالة</button></td>
          </tr>`).join('')}
        </tbody></table>`}
    </div>`;

  robrunSelectedMember = null;
  robrunLiveState = {
    sessionId: session ? session.id : null,
    status: state.status,
    hasSession: !!session,
    joinedCount: participants.length,
    channelId: state.settings.channel_id,
    panelUrl: state.panelUrl,
  };
  robrunStartLivePoll(robrunPollParticipants);
}

/** Refreshes the list when someone joins/leaves via Discord, keeping the search box intact. */
async function robrunPollParticipants() {
  if (!document.getElementById('rb-participants-page')) { robrunClearTimers(); return; }
  const live = await api('/api/robrun/live');
  const prev = robrunLiveState;
  const sessionId = live.session ? live.session.id : null;
  const changed = !prev
    || prev.status !== live.status
    || prev.sessionId !== sessionId
    || prev.joinedCount !== live.joinedCount;
  if (!changed) return;

  const query = document.getElementById('rb-member-search')?.value || '';
  const selectedId = robrunSelectedMember?.id || null;
  await pageRobrunParticipants();
  const input = document.getElementById('rb-member-search');
  if (input && query) input.value = query;
  if (selectedId) robrunPickMember(selectedId);
}

async function robrunSearchMembers(query) {
  const q = String(query || '').trim();
  const resultsBox = document.getElementById('rb-member-results');
  robrunSelectedMember = null;
  const selectedBox = document.getElementById('rb-selected-member');
  if (selectedBox) selectedBox.innerHTML = '';
  if (!resultsBox) return;
  if (robrunMemberSearchTimer) clearTimeout(robrunMemberSearchTimer);
  if (q.length < 2) { resultsBox.innerHTML = ''; return; }
  robrunMemberSearchTimer = setTimeout(async () => {
    try {
      const members = await api(`/api/discord/members?q=${encodeURIComponent(q)}`);
      robrunMemberResults = Array.isArray(members) ? members : [];
      if (robrunMemberResults.length === 0) {
        resultsBox.innerHTML = '<div class="hint">لا توجد نتائج — يمكنك لصق User ID مباشرة.</div>';
        return;
      }
      resultsBox.innerHTML = robrunMemberResults.map((m) => `
        <div class="rb-member-item" onclick="robrunPickMember('${m.id}')">
          <img src="${escapeHtml(m.avatar)}" alt="" class="rb-member-avatar">
          <div><div class="rb-member-name">${escapeHtml(m.displayName)}</div><div class="rb-member-user">@${escapeHtml(m.username)}</div></div>
        </div>`).join('');
    } catch (e) {
      resultsBox.innerHTML = `<div class="hint" style="color:var(--danger)">${escapeHtml(e.message)}</div>`;
    }
  }, 300);
}

function robrunPickMember(id) {
  const member = robrunMemberResults.find((m) => m.id === id);
  if (!member) return;
  robrunSelectedMember = member;
  const box = document.getElementById('rb-selected-member');
  const search = document.getElementById('rb-member-search');
  if (search) search.value = member.displayName;
  if (box) {
    box.innerHTML = `<div class="rb-selected-chip"><img src="${escapeHtml(member.avatar)}" alt="" class="rb-member-avatar"> <b>${escapeHtml(member.displayName)}</b> <span>@${escapeHtml(member.username)} · ${escapeHtml(member.id)}</span></div>`;
  }
}

async function robrunAddParticipant() {
  const input = document.getElementById('rb-member-search');
  const raw = robrunSelectedMember?.id || (input?.value || '').trim();
  if (!/^\d{17,20}$/.test(raw)) { toast('اختر عضوًا من النتائج أو الصق User ID صالحًا', 'error'); return; }
  try {
    await api('/api/robrun/participants', { method: 'POST', body: JSON.stringify({ userId: raw }) });
    toast('تمت إضافة العضو وتحديث اللوحة', 'success');
    navigate('robrun-participants');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunRemoveParticipant(userId) {
  if (!(await confirmModal('إزالة مشارك', 'سيتم إزالة العضو من قائمة المشاركين فقط، دون حذف حسابه أو رتبه أو أي صلاحيات Discord. هل تريد المتابعة؟'))) return;
  try {
    await api(`/api/robrun/participants/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    toast('تمت إزالة العضو وتحديث العدد', 'success');
    navigate('robrun-participants');
  } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------
// Robrun History
// ------------------------------------------------------------
async function pageRobrunHistory() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل سجل الجلسات...</div>';
  const data = await api('/api/robrun/history');
  const sessions = data.sessions || [];

  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🕘 Session History</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-secondary" onclick="navigate('robrun-history')">🔄 تحديث</button>
          <button class="btn-secondary" onclick="navigate('robrun')">🎯 Robrun Manager</button>
        </div>
      </div>
      <div class="panel-desc">سجل دائم لكل دورات Robrun. الجلسات السابقة لا تُحذف عند بدء جلسة جديدة، ولا يمكن تحويل جلسة منتهية إلى نشطة.</div>
      ${sessions.length === 0 ? '<div class="empty">لا توجد جلسات سابقة بعد.</div>' : `
      <table class="table">
        <thead><tr><th>#</th><th>الكود</th><th>البداية</th><th>النهاية</th><th>المدة</th><th>الحالة</th><th>المشاركون</th><th></th></tr></thead>
        <tbody>
          ${sessions.map((s) => `<tr>
            <td>${s.id}</td>
            <td><code>${escapeHtml(s.server_code || '—')}</code></td>
            <td>${formatDate(s.started_at)}</td>
            <td>${s.ended_at ? formatDate(s.ended_at) : '—'}</td>
            <td>${escapeHtml(s.duration || '—')}</td>
            <td>${robrunStatusBadge(s.status)}</td>
            <td>${s.participant_count ?? 0}</td>
            <td style="white-space:nowrap">
              <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="robrunShowSession(${s.id})">👁️ تفاصيل</button>
              <a class="btn-secondary" style="padding:5px 10px;font-size:12px" href="/api/robrun/history/${s.id}/export">⬇️ CSV</a>
            </td>
          </tr>`).join('')}
        </tbody>
      </table>`}
      <div id="rb-session-details" style="margin-top:16px"></div>
    </div>`;

  robrunCache = await api('/api/robrun/state');
}

async function robrunShowSession(id) {
  const box = document.getElementById('rb-session-details');
  if (!box) return;
  box.innerHTML = '<div class="loader">جارٍ تحميل التفاصيل...</div>';
  try {
    const data = await api(`/api/robrun/history/${id}`);
    const s = data.session;
    const participants = data.participants || [];
    box.innerHTML = `
      <div class="panel" style="background:var(--bg-elev-2)">
        <div class="panel-header"><div class="panel-title">الجلسة #${s.id} · ${robrunStatusBadge(s.status)}</div></div>
        <div class="grid">
          <div class="card"><div class="label">🔑 الكود</div><div class="value" style="font-size:16px;font-family:monospace">${escapeHtml(s.server_code || '—')}</div></div>
          <div class="card"><div class="label">🚀 البداية</div><div class="value" style="font-size:13px">${formatDate(s.started_at)}</div></div>
          <div class="card"><div class="label">🏁 النهاية</div><div class="value" style="font-size:13px">${s.ended_at ? formatDate(s.ended_at) : '—'}</div></div>
          <div class="card"><div class="label">⏱️ المدة</div><div class="value" style="font-size:16px">${escapeHtml(s.duration || '—')}</div></div>
          <div class="card"><div class="label">👥 المشاركون</div><div class="value">${participants.length}</div></div>
        </div>
        ${participants.length === 0 ? '<div class="empty">لا يوجد مشاركون في هذه الجلسة.</div>' : `
        <table class="table" style="margin-top:12px"><thead><tr><th>العضو</th><th>Username</th><th>User ID</th><th>الانضمام</th><th>المصدر</th></tr></thead><tbody>
          ${participants.map((p) => `<tr>
            <td>${escapeHtml(p.display_name || p.username || p.user_id)}</td>
            <td>${p.username ? '@' + escapeHtml(p.username) : '—'}</td>
            <td><code>${escapeHtml(p.user_id)}</code></td>
            <td>${formatDate(p.joined_at)}</td>
            <td>${escapeHtml(p.registration_source)}</td>
          </tr>`).join('')}
        </tbody></table>`}
      </div>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    box.innerHTML = `<div class="panel-desc" style="color:var(--danger)">${escapeHtml(e.message)}</div>`;
  }
}

// ------------------------------------------------------------
// Robrun Features
// ------------------------------------------------------------
function rbVal(id) {
  const el = document.getElementById(id);
  return el ? el.value : '';
}
function rbChk(id) {
  return !!document.getElementById(id)?.checked;
}
function rbMulti(id) {
  const el = document.getElementById(id);
  return el ? [...el.selectedOptions].map((o) => o.value) : [];
}
function rbChannelOptions(selected, types, emptyLabel = '— بدون —') {
  const list = (discordChannels || []).filter((c) => types.includes(c.type));
  return `<option value="">${emptyLabel}</option>` + list.map((c) =>
    `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('');
}
function rbCategoryOptions(selected) {
  return rbChannelOptions(selected, [4], '— بدون فئة —');
}
function rbRoleOptions(selected, emptyLabel = '— بدون —') {
  return `<option value="">${emptyLabel}</option>` + (discordRoles || []).map((r) =>
    `<option value="${r.id}" ${r.id === selected ? 'selected' : ''}>@${escapeHtml(r.name)}</option>`).join('');
}
function rbMultiChannelOptions(selected, types) {
  const set = new Set(selected || []);
  return (discordChannels || []).filter((c) => types.includes(c.type)).map((c) =>
    `<option value="${c.id}" ${set.has(c.id) ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('');
}
function rbMultiRoleOptions(selected) {
  const set = new Set(selected || []);
  return (discordRoles || []).map((r) =>
    `<option value="${r.id}" ${set.has(r.id) ? 'selected' : ''}>@${escapeHtml(r.name)}</option>`).join('');
}
function rbCheck(id, label, checked) {
  return `<label class="rb-check"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}> ${label}</label>`;
}
function rbText(id, label, value, opts = {}) {
  return `<div class="form-row"><label>${label}</label><input id="${id}" value="${escapeHtml(value ?? '')}" ${opts.max ? `maxlength="${opts.max}"` : ''} ${opts.type ? `type="${opts.type}"` : ''} placeholder="${escapeHtml(opts.placeholder || '')}"></div>`;
}
function rbArea(id, label, value, opts = {}) {
  return `<div class="form-row"><label>${label}</label><textarea id="${id}" rows="${opts.rows || 2}" ${opts.max ? `maxlength="${opts.max}"` : ''}>${escapeHtml(value ?? '')}</textarea></div>`;
}

function robrunSettlementAreaRow(area) {
  return `<div class="rb-settlement-row" data-area-row data-id="${escapeHtml(area.id)}">
    <input data-area-name value="${escapeHtml(area.name)}" placeholder="اسم المنطقة" maxlength="120">
    <input data-area-number type="number" value="${Number(area.number) || 0}" style="width:100px" title="رقم المنطقة">
    <button class="btn-secondary" type="button" onclick="robrunMoveSettlementArea(this,-1)" title="أعلى">⬆️</button>
    <button class="btn-secondary" type="button" onclick="robrunMoveSettlementArea(this,1)" title="أسفل">⬇️</button>
    <button class="btn-danger-ghost" type="button" onclick="this.closest('[data-area-row]').remove()">🗑️</button>
  </div>`;
}
function robrunReadSettlementAreas() {
  return [...document.querySelectorAll('#rb-settlement-areas [data-area-row]')].map((row, i) => ({
    id: row.dataset.id || `area_${i + 1}`,
    name: row.querySelector('[data-area-name]')?.value || `Area ${i + 1}`,
    number: Number(row.querySelector('[data-area-number]')?.value || i + 1),
  }));
}
function robrunRenderSettlementAreas(areas) {
  const box = document.getElementById('rb-settlement-areas');
  if (box) box.innerHTML = (areas || []).map(robrunSettlementAreaRow).join('');
}
function robrunAddSettlementArea() {
  const areas = robrunReadSettlementAreas();
  areas.push({ id: `area_${Date.now()}_${Math.floor(Math.random() * 1000)}`, name: `Area ${areas.length + 1}`, number: areas.length + 1 });
  robrunRenderSettlementAreas(areas);
}
function robrunMoveSettlementArea(btn, direction) {
  const row = btn.closest('[data-area-row]');
  if (!row) return;
  const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!sibling) return;
  if (direction < 0) row.parentElement.insertBefore(row, sibling);
  else row.parentElement.insertBefore(sibling, row);
}

function robrunInfoPageRow(page) {
  return `<div class="rb-subpanel" data-info-page data-id="${escapeHtml(page.id)}">
    <div class="rb-subtitle">Info Page</div>
    <div class="form-row"><label>Image URL</label><input data-info-image value="${escapeHtml(page.imageUrl || '')}" placeholder="https://..." maxlength="2000"></div>
    <div class="form-row"><label>Title</label><input data-info-title value="${escapeHtml(page.title || '')}" maxlength="256"></div>
    <div class="form-row"><label>Description</label><textarea data-info-desc rows="2" maxlength="3000">${escapeHtml(page.description || '')}</textarea></div>
    <div class="form-row"><label>Emoji</label><input data-info-emoji value="${escapeHtml(page.emoji || '')}" maxlength="100"></div>
    <div class="form-row">
      <label>Upload Image (≤ 4MB)</label>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onchange="robrunUploadInfoImage(this, '${escapeHtml(page.id)}')">
      <div data-info-preview="${escapeHtml(page.id)}">${robrunInfoImagePreviewHtml(page.id)}</div>
    </div>
    <div class="btn-row" style="margin:0">
      <button class="btn-secondary" type="button" onclick="robrunMoveInfoPage(this,-1)">⬆️</button>
      <button class="btn-secondary" type="button" onclick="robrunMoveInfoPage(this,1)">⬇️</button>
      <button class="btn-danger-ghost" type="button" onclick="this.closest('[data-info-page]').remove()">🗑️ حذف</button>
    </div>
  </div>`;
}
function robrunInfoImagePreviewHtml(pageId) {
  if (!robrunInfoImagePages.has(pageId)) return '<span class="hint">لا توجد صورة مرفوعة — يمكن استخدام Image URL أعلاه.</span>';
  return `<div style="display:flex;gap:8px;align-items:center;margin-top:6px">
    <img src="/api/robrun/info-image/${encodeURIComponent(pageId)}?t=${Date.now()}" alt="info" style="max-width:160px;max-height:90px;border-radius:6px">
    <button class="btn-danger-ghost" type="button" onclick="robrunRemoveInfoImage('${escapeHtml(pageId)}')">🗑️ إزالة الصورة</button>
  </div>`;
}
function robrunUpdateInfoImagePreview(pageId) {
  const el = document.querySelector(`[data-info-preview="${pageId}"]`);
  if (el) el.innerHTML = robrunInfoImagePreviewHtml(pageId);
}
async function robrunUploadInfoImage(input, pageId) {
  const file = input?.files && input.files[0];
  if (!file) return;
  if (file.size > 4 * 1024 * 1024) { toast('حجم الصورة أكبر من 4MB', 'error'); return; }
  try {
    const res = await fetch(`/api/robrun/info-image/${encodeURIComponent(pageId)}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    const data = await res.json().catch(() => ({ error: res.statusText }));
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    robrunInfoImagePages.add(pageId);
    robrunUpdateInfoImagePreview(pageId);
    toast('تم رفع صورة Info', 'success');
  } catch (e) { toast(e.message, 'error'); }
}
async function robrunRemoveInfoImage(pageId) {
  try {
    await api(`/api/robrun/info-image/${encodeURIComponent(pageId)}`, { method: 'DELETE' });
    robrunInfoImagePages.delete(pageId);
    robrunUpdateInfoImagePreview(pageId);
    toast('تمت إزالة صورة Info', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

function robrunReadInfoPages() {
  return [...document.querySelectorAll('#rb-info-pages [data-info-page]')].map((row, i) => ({
    id: row.dataset.id || `page_${i + 1}`,
    imageUrl: row.querySelector('[data-info-image]')?.value || '',
    title: row.querySelector('[data-info-title]')?.value || `Info ${i + 1}`,
    description: row.querySelector('[data-info-desc]')?.value || '',
    emoji: row.querySelector('[data-info-emoji]')?.value || '',
  }));
}
function robrunRenderInfoPages(pages) {
  const box = document.getElementById('rb-info-pages');
  if (box) box.innerHTML = (pages || []).slice(0, 10).map(robrunInfoPageRow).join('');
}
function robrunAddInfoPage() {
  const pages = robrunReadInfoPages();
  if (pages.length >= 10) { toast('الحد الأقصى 10 صور', 'error'); return; }
  pages.push({ id: `page_${Date.now()}_${Math.floor(Math.random() * 1000)}`, imageUrl: '', title: `Info ${pages.length + 1}`, description: '', emoji: '' });
  robrunRenderInfoPages(pages);
}
function robrunMoveInfoPage(btn, direction) {
  const row = btn.closest('[data-info-page]');
  if (!row) return;
  const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!sibling) return;
  if (direction < 0) row.parentElement.insertBefore(row, sibling);
  else row.parentElement.insertBefore(sibling, row);
}
function robrunConflictLocationRow(loc) {
  return `<div class="rb-settlement-row" data-conflict-loc data-id="${escapeHtml(loc.id)}">
    <input data-conflict-name value="${escapeHtml(loc.name)}" placeholder="اسم الموقع" maxlength="120">
    <button class="btn-secondary" type="button" onclick="robrunMoveConflictLocation(this,-1)">⬆️</button>
    <button class="btn-secondary" type="button" onclick="robrunMoveConflictLocation(this,1)">⬇️</button>
    <button class="btn-danger-ghost" type="button" onclick="this.closest('[data-conflict-loc]').remove()">🗑️</button>
  </div>`;
}
function robrunReadConflictLocations() {
  return [...document.querySelectorAll('#rb-conflict-locations [data-conflict-loc]')].map((row, i) => ({
    id: row.dataset.id || `loc_${i + 1}`,
    name: row.querySelector('[data-conflict-name]')?.value || `Location ${i + 1}`,
  }));
}
function robrunRenderConflictLocations(locations) {
  const box = document.getElementById('rb-conflict-locations');
  if (box) box.innerHTML = (locations || []).map(robrunConflictLocationRow).join('');
}
function robrunAddConflictLocation() {
  const locations = robrunReadConflictLocations();
  locations.push({ id: `loc_${Date.now()}_${Math.floor(Math.random() * 1000)}`, name: `Location ${locations.length + 1}` });
  robrunRenderConflictLocations(locations);
}
function robrunMoveConflictLocation(btn, direction) {
  const row = btn.closest('[data-conflict-loc]');
  if (!row) return;
  const sibling = direction < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!sibling) return;
  if (direction < 0) row.parentElement.insertBefore(row, sibling);
  else row.parentElement.insertBefore(sibling, row);
}
function robrunUtcInput(ms) {
  if (!ms) return '';
  return new Date(Number(ms)).toISOString().slice(0, 16);
}
function robrunParseUtcInput(value) {
  if (!value) return 0;
  const ms = Date.parse(`${value}:00Z`);
  return Number.isFinite(ms) ? ms : 0;
}

function robrunPreviewInfoGallery() {
  const box = document.getElementById('rb-info-preview');
  const pages = robrunReadInfoPages();
  if (!box) return;
  if (pages.length === 0) { box.innerHTML = '<div class="hint">لا توجد صفحات.</div>'; return; }
  const p = pages[0];
  box.innerHTML = `<div class="rb-container rb-accent-active">
    <div class="rb-heading">${escapeHtml([p.emoji, p.title].filter(Boolean).join(' '))}</div>
    <div class="rb-desc">${robrunMd(p.description)}</div>
    ${p.imageUrl ? `<img class="rb-image" src="${escapeHtml(p.imageUrl)}" alt="info">` : ''}
    <div class="rb-footer">1 / ${pages.length}</div>
  </div>`;
}

async function pageRobrunFeatures() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل ميزات Robrun...</div>';
  const [featuresData, clanData, helpData, voiceData, settlementData] = await Promise.all([
    api('/api/robrun/features'),
    api('/api/robrun/clan-requests').catch(() => ({ requests: [] })),
    api('/api/robrun/help-requests').catch(() => ({ requests: [] })),
    api('/api/robrun/voice-invites').catch(() => ({ invites: [] })),
    api('/api/robrun/settlement').catch(() => ({ sessionId: null, settlement: null })),
  ]);
  const f = featuresData.features;
  const sc = featuresData.sessionChannels;
  robrunInfoImagePages = new Set(featuresData.infoImagePages || []);
  const clanRequests = clanData.requests || [];
  const helpRequests = helpData.requests || [];
  const voiceInvites = voiceData.invites || [];

  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🧩 Robrun Features</div>
        <div class="btn-row" style="margin:0">
          <button class="btn-primary" onclick="robrunSaveFeatures(this)">💾 Save All Features</button>
          <button class="btn-secondary" onclick="navigate('robrun')">🎯 Robrun Manager</button>
        </div>
      </div>
      <div class="panel-desc">كل الميزات اختيارية وتُحدَّث في نفس لوحة Discord الواحدة. الحقول الفارغة تعني استخدام الافتراضي.</div>
      <div class="btn-row">
        <button class="btn-secondary" onclick="navigate('robrun-customize')">🖼️ Image / Text Manager</button>
        <button class="btn-secondary" onclick="navigate('texts')">📝 Text Customizer</button>
        <button class="btn-secondary" onclick="navigate('emojis')">🔣 Emoji Customizer</button>
        <button class="btn-secondary" onclick="navigate('robrun-wipe')">🧹 Wipe Manager</button>
      </div>
    </div>

    ${sc ? `<div class="panel">
      <div class="panel-header"><div class="panel-title">🔗 قنوات الجلسة الحالية / الأخيرة</div></div>
      <div class="grid">
        <div class="card"><div class="label">Text Channel</div><div class="value" style="font-size:14px">${sc.text_channel_id ? escapeHtml(channelName(sc.text_channel_id)) : '—'}</div><div class="sub"><code>${escapeHtml(sc.text_channel_id || '')}</code></div></div>
        <div class="card"><div class="label">Forum Thread</div><div class="value" style="font-size:14px">${escapeHtml(sc.forum_thread_id || '—')}</div><div class="sub">Forum: <code>${escapeHtml(sc.forum_channel_id || '')}</code></div></div>
        <div class="card"><div class="label">Locked</div><div class="value" style="font-size:16px">${sc.locked_at ? '🔒 Yes' : '🔓 No'}</div></div>
      </div>
    </div>` : ''}

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎙️ Auto Join (Voice)</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-aj-enabled', 'تفعيل التسجيل التلقائي من الصوت', f.autoJoin.enabled)} ${rbCheck('rb-f-aj-remove', 'إزالة اللاعب عند مغادرة القناة', f.autoJoin.removeOnLeave)} ${rbCheck('rb-f-aj-remove-role', 'إزالة الرتبة عند الإزالة', f.autoJoin.removeRoleOnLeave)}</div>
        <div class="form-row"><label>Voice Channels المحددة (Ctrl للاختيار المتعدد)</label><select id="rb-f-aj-voices" multiple size="6">${rbMultiChannelOptions(f.autoJoin.voiceChannelIds, [2])}</select></div>
        <div class="form-row"><label>الرتبة الممنوحة بعد الموافقة</label><select id="rb-f-aj-role">${rbRoleOptions(f.autoJoin.roleId)}</select></div>
        ${rbText('rb-f-aj-title', 'عنوان رسالة التحقق', f.autoJoin.title, { max: 256 })}
        ${rbArea('rb-f-aj-text', 'نص رسالة التحقق', f.autoJoin.text, { max: 2000 })}
        ${rbText('rb-f-aj-code-label', 'نص Server Code', f.autoJoin.serverCodeLabel, { max: 80 })}
        ${rbText('rb-f-aj-yes', 'نص زر الموافقة', f.autoJoin.yesLabel, { max: 80 })}
        ${rbText('rb-f-aj-no', 'نص زر الرفض', f.autoJoin.noLabel, { max: 80 })}
        ${rbText('rb-f-aj-yes-emoji', 'إيموجي الموافقة', f.autoJoin.yesEmoji, { max: 100 })}
        ${rbText('rb-f-aj-no-emoji', 'إيموجي الرفض', f.autoJoin.noEmoji, { max: 100 })}
        ${rbText('rb-f-aj-success', 'نص نجاح التسجيل', f.autoJoin.successText, { max: 500 })}
        ${rbText('rb-f-aj-reject', 'نص الرفض', f.autoJoin.rejectText, { max: 500 })}
        ${rbText('rb-f-aj-dm-failed', 'نص فشل إرسال DM', f.autoJoin.dmFailedText, { max: 500 })}
        ${rbText('rb-f-aj-no-session', 'نص عدم وجود جلسة', f.autoJoin.noSessionText, { max: 500 })}
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎮 Join Button</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-join-confirm', 'إظهار نافذة تأكيد قبل الانضمام', f.join.confirmEnabled)}</div>
        ${rbText('rb-f-join-emoji', 'إيموجي عنوان التأكيد', f.join.confirmEmoji, { max: 100 })}
        ${rbText('rb-f-join-title', 'عنوان التأكيد', f.join.confirmTitle, { max: 256 })}
        ${rbArea('rb-f-join-text', 'نص التأكيد', f.join.confirmText, { max: 2000 })}
        ${rbText('rb-f-join-code-label', 'عنوان Server Code', f.join.serverCodeLabel, { max: 80 })}
        ${rbText('rb-f-join-code-emoji', 'إيموجي Server Code', f.join.serverCodeEmoji, { max: 100 })}
        ${rbText('rb-f-join-members-label', 'عنوان Members Joined', f.join.membersLabel, { max: 80 })}
        ${rbText('rb-f-join-members-emoji', 'إيموجي Members', f.join.membersEmoji, { max: 100 })}
        ${rbText('rb-f-join-age-label', 'عنوان Server Age', f.join.ageLabel, { max: 80 })}
        ${rbText('rb-f-join-age-emoji', 'إيموجي Server Age', f.join.ageEmoji, { max: 100 })}
        ${rbText('rb-f-join-remaining-label', 'عنوان Remaining', f.join.remainingLabel, { max: 80 })}
        ${rbText('rb-f-join-remaining-emoji', 'إيموجي Remaining', f.join.remainingEmoji, { max: 100 })}
        ${rbText('rb-f-join-confirm-btn', 'زر التأكيد', f.join.confirmButton, { max: 80 })}
        ${rbText('rb-f-join-confirm-btn-emoji', 'إيموجي زر التأكيد', f.join.confirmButtonEmoji, { max: 100 })}
        ${rbText('rb-f-join-cancel-btn', 'زر الإلغاء', f.join.cancelButton, { max: 80 })}
        ${rbText('rb-f-join-cancel-btn-emoji', 'إيموجي زر الإلغاء', f.join.cancelButtonEmoji, { max: 100 })}
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">ℹ️ Info Gallery (حتى 10 صور)</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-info-enabled', 'تفعيل زر Info', f.info.enabled)}</div>
        ${rbText('rb-f-info-label', 'نص الزر', f.info.buttonLabel, { max: 80 })}
        ${rbText('rb-f-info-emoji', 'إيموجي الزر', f.info.emoji, { max: 100 })}
        ${rbText('rb-f-info-color', 'لون التمييز (Hex)', f.info.accentColor, { max: 7, placeholder: '#c3c3c3' })}
        ${rbText('rb-f-info-prev-emoji', 'إيموجي زر Previous', f.info.prevEmoji, { max: 100 })}
        ${rbText('rb-f-info-next-emoji', 'إيموجي زر Next', f.info.nextEmoji, { max: 100 })}
        <div class="form-row">
          <label>صور Info والنصوص المرتبطة بها</label>
          <div id="rb-info-pages" class="rb-settlement-list"></div>
          <div class="btn-row">
            <button class="btn-secondary" type="button" onclick="robrunAddInfoPage()">➕ إضافة صورة</button>
            <button class="btn-secondary" type="button" onclick="robrunPreviewInfoGallery()">👁️ معاينة</button>
          </div>
          <div id="rb-info-preview" class="rb-preview" style="margin-top:10px"></div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🚨 Emergency Help</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-help-enabled', 'تفعيل زر Help', f.help.enabled)} ${rbCheck('rb-f-help-mention-players', 'منشن كل اللاعبين', f.help.mentionPlayers)}</div>
        ${rbText('rb-f-help-label', 'نص الزر', f.help.buttonLabel, { max: 80 })}
        ${rbText('rb-f-help-emoji', 'إيموجي الزر', f.help.buttonEmoji, { max: 100 })}
        ${rbText('rb-f-help-title-emoji', 'إيموجي عنوان نافذة Help', f.help.titleEmoji, { max: 100 })}
        ${rbText('rb-f-help-title', 'عنوان نافذة Help', f.help.title, { max: 256 })}
        ${rbArea('rb-f-help-description', 'وصف نافذة Help', f.help.description, { max: 2000 })}
        ${rbText('rb-f-help-select-placeholder', 'Placeholder قائمة الاختيار', f.help.selectPlaceholder, { max: 150 })}
        ${rbText('rb-f-help-type-label', 'نص Type', f.help.typeLabel, { max: 80 })}
        ${rbText('rb-f-help-from-label', 'نص From', f.help.fromLabel, { max: 80 })}
        ${rbText('rb-f-help-details-heading', 'عنوان Details', f.help.detailsHeading, { max: 80 })}
        ${rbText('rb-f-help-footer', 'Footer ({date} و{time})', f.help.footerText, { max: 200 })}
        <div class="form-row"><label>قناة استقبال الطلبات</label><select id="rb-f-help-channel">${rbChannelOptions(f.help.channelId, [0, 5], '— قناة اللوحة —')}</select></div>
        <div class="form-row"><label>رتبة المنشن (بدل منشن اللاعبين)</label><select id="rb-f-help-role">${rbRoleOptions(f.help.mentionRoleId)}</select></div>
        ${rbText('rb-f-help-cooldown', 'Cooldown بالثواني', f.help.cooldownSeconds, { type: 'number' })}
        ${rbText('rb-f-help-image', 'رابط صورة التنبيه', f.help.imageUrl, { max: 2000 })}
        ${rbText('rb-f-help-color', 'لون التمييز (Hex)', f.help.accentColor, { max: 7 })}
        ${rbText('rb-f-help-details-label', 'عنوان حقل التفاصيل', f.help.detailsLabel, { max: 45 })}
        ${rbText('rb-f-help-success', 'نص النجاح', f.help.successText, { max: 500 })}
        ${rbText('rb-f-help-failure', 'نص الفشل', f.help.failureText, { max: 500 })}
        ${rbText('rb-f-help-player-only', 'نص منع غير اللاعبين', f.help.playerOnlyText, { max: 500 })}
        ${rbText('rb-f-help-cooldown-text', 'نص الانتظار ({seconds})', f.help.cooldownText, { max: 500 })}
        ${['self_raid', 'other_raid', 'emergency'].map((key) => `
          <div class="rb-subpanel">
            <div class="rb-subtitle">${key}</div>
            ${rbText(`rb-f-help-${key}-label`, 'Label', f.help.types[key].label, { max: 80 })}
            ${rbText(`rb-f-help-${key}-emoji`, 'Emoji', f.help.types[key].emoji, { max: 100 })}
            ${rbArea(`rb-f-help-${key}-text`, 'Text', f.help.types[key].text, { max: 1000 })}
          </div>`).join('')}
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🏘️ Settlement</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-set-enabled', 'إظهار Settlement في اللوحة', f.settlement.enabled)}</div>
        ${rbText('rb-f-set-title', 'العنوان', f.settlement.title, { max: 100 })}
        ${rbText('rb-f-set-emoji', 'الإيموجي (Unicode أو Custom)', f.settlement.emoji, { max: 100 })}
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🏘️ Settlement Data — الجلسة</div></div>
      <div class="panel-desc">${settlementData.sessionId ? `تُعدَّل بيانات الجلسة النشطة #${settlementData.sessionId}. تُصفَّر عند انتهاء الجلسة وتبقى محفوظة في السجل.` : 'لا توجد جلسة نشطة. ابدأ سيرفرًا أولًا لتعديل Settlement الخاص به.'}</div>
      <div class="form-grid">
        ${rbText('rb-f-set-level', 'مستوى Settlement', settlementData.settlement?.level || '', { max: 50 })}
        <div class="form-row">
          <label>المناطق (الترتيب من أعلى لأسفل)</label>
          <div id="rb-settlement-areas" class="rb-settlement-list"></div>
          <div class="btn-row">
            <button class="btn-secondary" type="button" onclick="robrunAddSettlementArea()">➕ إضافة منطقة</button>
            <button class="btn-primary" type="button" onclick="robrunSaveSettlement(this)" ${settlementData.sessionId ? '' : 'disabled'}>💾 حفظ Settlement وتحديث اللوحة</button>
          </div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">📨 Clan Invite Request</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-clan-enabled', 'تفعيل زر الطلب', f.clan.enabled)} ${rbCheck('rb-f-clan-dm', 'إرسال إشعار خاص للعضو', f.clan.notifyDm)}</div>
        ${rbText('rb-f-clan-label', 'نص الزر', f.clan.buttonLabel, { max: 80 })}
        ${rbText('rb-f-clan-emoji', 'إيموجي الزر', f.clan.buttonEmoji, { max: 100 })}
        <div class="form-row"><label>قناة طلبات الكلان</label><select id="rb-f-clan-channel">${rbChannelOptions(f.clan.channelId, [0, 5], '— قناة اللوحة —')}</select></div>
        <div class="form-row"><label>الرتب المسموح لها بالتأكيد</label><select id="rb-f-clan-roles" multiple size="5">${rbMultiRoleOptions(f.clan.adminRoleIds)}</select></div>
        ${rbText('rb-f-clan-title', 'عنوان الطلب', f.clan.title, { max: 256 })}
        ${rbText('rb-f-clan-player-label', 'عنوان حقل Player ID', f.clan.playerIdLabel, { max: 45 })}
        ${rbText('rb-f-clan-image', 'رابط الصورة', f.clan.imageUrl, { max: 2000 })}
        ${rbText('rb-f-clan-color', 'لون التمييز (Hex)', f.clan.accentColor, { max: 7 })}
        ${rbText('rb-f-clan-success', 'نص نجاح الإرسال', f.clan.successText, { max: 500 })}
        ${rbText('rb-f-clan-invalid', 'نص Player ID غير صالح', f.clan.invalidText, { max: 500 })}
        ${rbText('rb-f-clan-already', 'نص الطلب المكرر', f.clan.alreadyText, { max: 500 })}
        ${rbText('rb-f-clan-confirm-label', 'نص زر التأكيد', f.clan.confirmLabel, { max: 80 })}
        ${rbText('rb-f-clan-confirm-emoji', 'إيموجي التأكيد', f.clan.confirmEmoji, { max: 100 })}
        <div class="rb-subtitle">رسالة DM عند تأكيد الدعوة</div>
        ${rbText('rb-f-clan-dm-title', 'عنوان DM', f.clan.dmTitle, { max: 256 })}
        ${rbArea('rb-f-clan-dm-text', 'نص DM', f.clan.dmText, { max: 2000 })}
        ${rbText('rb-f-clan-dm-confirm', 'نص التأكيد', f.clan.dmConfirmText, { max: 500 })}
        ${rbText('rb-f-clan-dm-player-label', 'نص Game Player ID', f.clan.dmPlayerIdText, { max: 80 })}
        ${rbText('rb-f-clan-dm-emoji', 'إيموجي DM', f.clan.dmEmoji, { max: 100 })}
        ${rbText('rb-f-clan-dm-image', 'صورة DM', f.clan.dmImageUrl, { max: 2000 })}
        ${rbText('rb-f-clan-dm-footer', 'Footer DM', f.clan.dmFooter, { max: 200 })}
        ${rbText('rb-f-clan-dm-color', 'Accent Color DM (Hex)', f.clan.dmAccentColor, { max: 7 })}
        ${rbText('rb-f-clan-dm-success', 'نص نجاح إرسال DM', f.clan.dmSuccessText, { max: 500 })}
        ${rbText('rb-f-clan-dm-failure', 'نص فشل إرسال DM', f.clan.dmFailureText, { max: 500 })}
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🎙️ Voice Verification Requests</div></div>
      ${voiceInvites.length === 0 ? '<div class="empty">لا توجد طلبات تحقق صوتي.</div>' : `<table class="table"><thead><tr><th>#</th><th>العضو</th><th>الجلسة</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>
        ${voiceInvites.map((v) => `<tr><td>${v.id}</td><td><code>${v.user_id}</code></td><td>#${v.session_id}</td><td><span class="badge ${v.status === 'accepted' ? 'success' : v.status === 'pending' ? 'warn' : 'muted'}">${escapeHtml(v.status)}</span></td><td>${formatDate(v.created_at)}</td></tr>`).join('')}
      </tbody></table>`}
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">📨 Clan Requests</div></div>
      ${clanRequests.length === 0 ? '<div class="empty">لا توجد طلبات.</div>' : `<table class="table"><thead><tr><th>#</th><th>العضو</th><th>Player ID</th><th>الحالة</th><th>تمت المراجعة</th><th>التاريخ</th></tr></thead><tbody>
        ${clanRequests.map((r) => `<tr><td>${r.id}</td><td>${escapeHtml(r.display_name || r.username || r.discord_id)}<br><code>${r.discord_id}</code></td><td><code>${escapeHtml(r.game_player_id)}</code></td><td><span class="badge ${r.status === 'invited' ? 'success' : 'warn'}">${escapeHtml(r.status)}</span></td><td>${r.reviewed_by ? escapeHtml(r.reviewed_by) : '—'}</td><td>${formatDate(r.created_at)}</td></tr>`).join('')}
      </tbody></table>`}
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🚨 Help Requests</div></div>
      ${helpRequests.length === 0 ? '<div class="empty">لا توجد طلبات.</div>' : `<table class="table"><thead><tr><th>#</th><th>العضو</th><th>النوع</th><th>التفاصيل</th><th>التاريخ</th></tr></thead><tbody>
        ${helpRequests.map((r) => `<tr><td>${r.id}</td><td>${escapeHtml(r.username || r.user_id)}<br><code>${r.user_id}</code></td><td>${escapeHtml(r.type)}</td><td>${escapeHtml(r.details || '—')}</td><td>${formatDate(r.created_at)}</td></tr>`).join('')}
      </tbody></table>`}
    </div>`;

  robrunRenderSettlementAreas(settlementData.settlement?.areas || []);
  robrunRenderInfoPages(f.info.pages || []);
}

async function robrunSaveSettlement(btn) {
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الحفظ...'; }
  try {
    const res = await api('/api/robrun/settlement', {
      method: 'PUT',
      body: JSON.stringify({
        level: rbVal('rb-f-set-level'),
        areas: robrunReadSettlementAreas(),
      }),
    });
    toast(res.panelError ? `تم الحفظ، لكن تحديث اللوحة فشل: ${res.panelError}` : 'تم حفظ Settlement وتحديث اللوحة', res.panelError ? 'error' : 'success');
    navigate('robrun-features');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

async function robrunSaveFeatures(btn) {
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الحفظ...'; }
  try {
    const features = {
      autoJoin: {
        enabled: rbChk('rb-f-aj-enabled'),
        voiceChannelIds: rbMulti('rb-f-aj-voices'),
        roleId: rbVal('rb-f-aj-role'),
        removeOnLeave: rbChk('rb-f-aj-remove'),
        removeRoleOnLeave: rbChk('rb-f-aj-remove-role'),
        title: rbVal('rb-f-aj-title'),
        text: rbVal('rb-f-aj-text'),
        serverCodeLabel: rbVal('rb-f-aj-code-label'),
        yesLabel: rbVal('rb-f-aj-yes'),
        noLabel: rbVal('rb-f-aj-no'),
        yesEmoji: rbVal('rb-f-aj-yes-emoji'),
        noEmoji: rbVal('rb-f-aj-no-emoji'),
        successText: rbVal('rb-f-aj-success'),
        rejectText: rbVal('rb-f-aj-reject'),
        dmFailedText: rbVal('rb-f-aj-dm-failed'),
        noSessionText: rbVal('rb-f-aj-no-session'),
      },
      join: {
        confirmEnabled: rbChk('rb-f-join-confirm'),
        confirmTitle: rbVal('rb-f-join-title'),
        confirmText: rbVal('rb-f-join-text'),
        confirmEmoji: rbVal('rb-f-join-emoji'),
        serverCodeLabel: rbVal('rb-f-join-code-label'),
        serverCodeEmoji: rbVal('rb-f-join-code-emoji'),
        membersLabel: rbVal('rb-f-join-members-label'),
        membersEmoji: rbVal('rb-f-join-members-emoji'),
        ageLabel: rbVal('rb-f-join-age-label'),
        ageEmoji: rbVal('rb-f-join-age-emoji'),
        remainingLabel: rbVal('rb-f-join-remaining-label'),
        remainingEmoji: rbVal('rb-f-join-remaining-emoji'),
        confirmButton: rbVal('rb-f-join-confirm-btn'),
        confirmButtonEmoji: rbVal('rb-f-join-confirm-btn-emoji'),
        cancelButton: rbVal('rb-f-join-cancel-btn'),
        cancelButtonEmoji: rbVal('rb-f-join-cancel-btn-emoji'),
      },
      info: {
        enabled: rbChk('rb-f-info-enabled'),
        buttonLabel: rbVal('rb-f-info-label'),
        emoji: rbVal('rb-f-info-emoji'),
        accentColor: rbVal('rb-f-info-color'),
        prevEmoji: rbVal('rb-f-info-prev-emoji'),
        nextEmoji: rbVal('rb-f-info-next-emoji'),
        pages: robrunReadInfoPages(),
      },
      help: {
        enabled: rbChk('rb-f-help-enabled'),
        buttonLabel: rbVal('rb-f-help-label'),
        buttonEmoji: rbVal('rb-f-help-emoji'),
        channelId: rbVal('rb-f-help-channel'),
        mentionRoleId: rbVal('rb-f-help-role'),
        mentionPlayers: rbChk('rb-f-help-mention-players'),
        cooldownSeconds: Number(rbVal('rb-f-help-cooldown')) || 0,
        imageUrl: rbVal('rb-f-help-image'),
        accentColor: rbVal('rb-f-help-color'),
        titleEmoji: rbVal('rb-f-help-title-emoji'),
        title: rbVal('rb-f-help-title'),
        description: rbVal('rb-f-help-description'),
        selectPlaceholder: rbVal('rb-f-help-select-placeholder'),
        typeLabel: rbVal('rb-f-help-type-label'),
        fromLabel: rbVal('rb-f-help-from-label'),
        detailsHeading: rbVal('rb-f-help-details-heading'),
        footerText: rbVal('rb-f-help-footer'),
        detailsLabel: rbVal('rb-f-help-details-label'),
        successText: rbVal('rb-f-help-success'),
        failureText: rbVal('rb-f-help-failure'),
        playerOnlyText: rbVal('rb-f-help-player-only'),
        cooldownText: rbVal('rb-f-help-cooldown-text'),
        types: {
          self_raid: { label: rbVal('rb-f-help-self_raid-label'), emoji: rbVal('rb-f-help-self_raid-emoji'), text: rbVal('rb-f-help-self_raid-text') },
          other_raid: { label: rbVal('rb-f-help-other_raid-label'), emoji: rbVal('rb-f-help-other_raid-emoji'), text: rbVal('rb-f-help-other_raid-text') },
          emergency: { label: rbVal('rb-f-help-emergency-label'), emoji: rbVal('rb-f-help-emergency-emoji'), text: rbVal('rb-f-help-emergency-text') },
        },
      },
      settlement: {
        enabled: rbChk('rb-f-set-enabled'),
        title: rbVal('rb-f-set-title'),
        emoji: rbVal('rb-f-set-emoji'),
      },
      clan: {
        enabled: rbChk('rb-f-clan-enabled'),
        buttonLabel: rbVal('rb-f-clan-label'),
        buttonEmoji: rbVal('rb-f-clan-emoji'),
        channelId: rbVal('rb-f-clan-channel'),
        adminRoleIds: rbMulti('rb-f-clan-roles'),
        notifyDm: rbChk('rb-f-clan-dm'),
        title: rbVal('rb-f-clan-title'),
        imageUrl: rbVal('rb-f-clan-image'),
        accentColor: rbVal('rb-f-clan-color'),
        playerIdLabel: rbVal('rb-f-clan-player-label'),
        successText: rbVal('rb-f-clan-success'),
        invalidText: rbVal('rb-f-clan-invalid'),
        alreadyText: rbVal('rb-f-clan-already'),
        confirmLabel: rbVal('rb-f-clan-confirm-label'),
        confirmEmoji: rbVal('rb-f-clan-confirm-emoji'),
        dmTitle: rbVal('rb-f-clan-dm-title'),
        dmText: rbVal('rb-f-clan-dm-text'),
        dmConfirmText: rbVal('rb-f-clan-dm-confirm'),
        dmPlayerIdText: rbVal('rb-f-clan-dm-player-label'),
        dmEmoji: rbVal('rb-f-clan-dm-emoji'),
        dmImageUrl: rbVal('rb-f-clan-dm-image'),
        dmFooter: rbVal('rb-f-clan-dm-footer'),
        dmAccentColor: rbVal('rb-f-clan-dm-color'),
        dmSuccessText: rbVal('rb-f-clan-dm-success'),
        dmFailureText: rbVal('rb-f-clan-dm-failure'),
      },
    };
    const res = await api('/api/robrun/features', { method: 'PUT', body: JSON.stringify({ features }) });
    toast(res.panelError ? `تم الحفظ، لكن تحديث اللوحة فشل: ${res.panelError}` : 'تم حفظ ميزات Robrun وتحديث اللوحة', res.panelError ? 'error' : 'success');
    navigate('robrun-features');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}
// ------------------------------------------------------------
// Robrun Announcements
// ------------------------------------------------------------
function robrunAnnouncementPreview() {
  const box = document.getElementById('rb-ann-preview');
  if (!box) return;
  const title = rbVal('rb-ann-title');
  const content = rbVal('rb-ann-content');
  const emoji = rbVal('rb-ann-emoji');
  const image = rbVal('rb-ann-image');
  box.innerHTML = `
    <div class="rb-container rb-accent-active">
      ${title ? `<div class="rb-heading">${escapeHtml(emoji ? emoji + ' ' : '')}${escapeHtml(title)}</div>` : ''}
      ${content ? `<div class="rb-desc">${robrunMd(content)}</div>` : ''}
      ${image ? `<img class="rb-image" src="${escapeHtml(image)}" alt="announcement">` : ''}
    </div>`;
}

async function pageRobrunAnnouncements() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل الإعلانات...</div>';
  const [data, featuresData] = await Promise.all([
    api('/api/robrun/announcements'),
    api('/api/robrun/features'),
  ]);
  const list = data.announcements || [];
  robrunAnnouncementRows = list;
  robrunAnnouncementEditing = null;
  const f = featuresData.features;
  const activeId = f.announcements?.activeId ?? null;
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">📣 Robrun Announcements</div>
        <div class="btn-row" style="margin:0"><button class="btn-secondary" onclick="navigate('robrun-announcements')">🔄 تحديث</button></div>
      </div>
      <div class="panel-desc">تظهر الإعلانات داخل رسالة ROB RUN نفسها في الأسفل — لا تُرسل رسالة Discord مستقلة ولا لوحة إضافية.</div>
      <div class="form-grid">
        ${rbText('rb-ann-title', 'عنوان الإعلان', '', { max: 256 })}
        ${rbArea('rb-ann-content', 'محتوى الإعلان', '', { max: 3900, rows: 4 })}
        ${rbText('rb-ann-emoji', 'إيموجي', '', { max: 100 })}
        ${rbText('rb-ann-image', 'رابط صورة', '', { max: 2000, placeholder: 'https://...' })}
        <div class="form-row"><label>معاينة</label><div id="rb-ann-preview" class="rb-preview"></div></div>
      </div>
      <div class="btn-row">
        <button class="btn-primary" onclick="robrunCreateAnnouncement(false, this)">💾 حفظ كمسودة</button>
        <button class="btn-primary" onclick="robrunCreateAnnouncement(true, this)">🖥️ إظهار في اللوحة</button>
        <button class="btn-secondary" onclick="robrunCancelAnnouncementEdit()">✖️ إلغاء التعديل</button>
      </div>
      <div id="rb-ann-edit-note" class="hint"></div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">🗂️ الإعلانات المحفوظة</div></div>
      ${list.length === 0 ? '<div class="empty">لا توجد إعلانات بعد.</div>' : `<table class="table"><thead><tr><th>#</th><th>العنوان</th><th>الحالة</th><th>التاريخ</th><th></th></tr></thead><tbody>
        ${list.map((a) => `<tr><td>${a.id}</td><td>${escapeHtml((a.emoji ? a.emoji + ' ' : '') + (a.title || '—'))}</td><td><span class="badge ${activeId === a.id ? 'success' : 'muted'}">${activeId === a.id ? 'ظاهر في اللوحة' : 'غير مفعّل'}</span></td><td>${formatDate(a.created_at)}</td><td style="white-space:nowrap">
          <button class="btn-primary" style="padding:5px 10px;font-size:12px" onclick="robrunSendAnnouncement(${a.id})">🖥️ عرض في اللوحة</button>
          <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="robrunEditAnnouncement(${a.id})">✏️ تعديل</button>
          <button class="btn-danger-ghost" style="padding:5px 10px;font-size:12px" onclick="robrunDeleteAnnouncement(${a.id})">🗑️</button>
        </td></tr>`).join('')}
      </tbody></table>`}
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">⚔️ Conflict</div></div>
      <div class="form-grid">
        <div class="rb-check-row">${rbCheck('rb-f-conflict-enabled', 'إظهار Conflict في اللوحة', f.conflict.enabled)}</div>
        ${rbText('rb-f-conflict-title', 'عنوان Conflict', f.conflict.title, { max: 100 })}
        ${rbText('rb-f-conflict-emoji', 'إيموجي Conflict', f.conflict.emoji, { max: 100 })}
        ${rbText('rb-f-conflict-location-label', 'اسم حقل Location', f.conflict.locationLabel, { max: 80 })}
        ${rbText('rb-f-conflict-time-label', 'اسم حقل Time', f.conflict.timeLabel, { max: 80 })}
        ${rbText('rb-f-conflict-income-label', 'اسم حقل الدخل', f.conflict.incomeLabel, { max: 80 })}
        ${rbText('rb-f-conflict-leader-label', 'اسم حقل رسالة القائد', f.conflict.leaderLabel, { max: 80 })}
        <div class="form-row">
          <label>المواقع</label>
          <div id="rb-conflict-locations" class="rb-settlement-list"></div>
          <div class="btn-row"><button class="btn-secondary" type="button" onclick="robrunAddConflictLocation()">➕ إضافة موقع</button></div>
        </div>
        <div class="form-row"><label>الموقع المختار</label><select id="rb-f-conflict-location">${(f.conflict.locations || []).map((l) => `<option value="${l.id}" ${l.id === f.conflict.selectedLocationId ? 'selected' : ''}>${escapeHtml(l.name)}</option>`).join('')}</select></div>
        <div class="form-row"><label>وقت الحدث (UTC)</label><input id="rb-f-conflict-time" type="datetime-local" value="${robrunUtcInput(f.conflict.time)}"><span class="hint">يُحوَّل إلى Discord Timestamp تلقائيًا.</span></div>
        <div class="form-row"><label>تنسيق العرض الأول</label><select id="rb-f-conflict-time-format">
          ${[['F','Full date/time'],['f','Short date/time'],['D','Long date'],['d','Short date'],['T','Long time'],['t','Short time'],['R','Relative']].map(([v,l]) => `<option value="${v}" ${f.conflict.timeFormat === v ? 'selected' : ''}>${v} — ${l}</option>`).join('')}
        </select></div>
        <div class="form-row"><label>Clan Income Per Hour</label><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="rb-f-conflict-income" type="number" step="0.01" min="0" value="${Number(f.conflict.income) || 0}" style="flex:1;min-width:160px"><input id="rb-f-conflict-currency" value="${escapeHtml(f.conflict.currency)}" placeholder="عملة / وحدة" maxlength="40" style="width:150px"></div></div>
        ${rbArea('rb-f-conflict-leader-message', 'Clan Leader Message', f.conflict.leaderMessage, { max: 1500, rows: 3 })}
        ${rbText('rb-f-conflict-logo', 'Conflict Logo (Thumbnail)', f.conflict.logoUrl, { max: 2000 })}
        ${rbText('rb-f-conflict-image', 'صورة Conflict الرئيسية', f.conflict.imageUrl, { max: 2000 })}
        ${rbText('rb-f-conflict-color', 'Accent Color', f.conflict.accentColor, { max: 7 })}
        ${rbText('rb-f-conflict-footer', 'Footer', f.conflict.footerText, { max: 200 })}
      </div>
      <div class="btn-row"><button class="btn-primary" onclick="robrunSaveConflict(this)">💾 حفظ Conflict وتحديث اللوحة</button></div>
    </div>`;

  ['rb-ann-title', 'rb-ann-content', 'rb-ann-emoji', 'rb-ann-image'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', robrunAnnouncementPreview);
  });
  robrunAnnouncementPreview();
  robrunRenderConflictLocations(f.conflict.locations || []);
}

async function robrunSaveConflict(btn) {
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الحفظ...'; }
  try {
    const conflict = {
      enabled: rbChk('rb-f-conflict-enabled'),
      title: rbVal('rb-f-conflict-title'),
      emoji: rbVal('rb-f-conflict-emoji'),
      locationLabel: rbVal('rb-f-conflict-location-label'),
      timeLabel: rbVal('rb-f-conflict-time-label'),
      incomeLabel: rbVal('rb-f-conflict-income-label'),
      leaderLabel: rbVal('rb-f-conflict-leader-label'),
      locations: robrunReadConflictLocations(),
      selectedLocationId: rbVal('rb-f-conflict-location'),
      time: robrunParseUtcInput(rbVal('rb-f-conflict-time')),
      timeFormat: rbVal('rb-f-conflict-time-format'),
      income: Number(rbVal('rb-f-conflict-income')) || 0,
      currency: rbVal('rb-f-conflict-currency'),
      leaderMessage: rbVal('rb-f-conflict-leader-message'),
      logoUrl: rbVal('rb-f-conflict-logo'),
      imageUrl: rbVal('rb-f-conflict-image'),
      accentColor: rbVal('rb-f-conflict-color'),
      footerText: rbVal('rb-f-conflict-footer'),
    };
    const res = await api('/api/robrun/features', { method: 'PUT', body: JSON.stringify({ features: { conflict } }) });
    toast(res.panelError ? `تم الحفظ، لكن تحديث اللوحة فشل: ${res.panelError}` : 'تم حفظ Conflict وتحديث اللوحة', res.panelError ? 'error' : 'success');
    navigate('robrun-announcements');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

async function robrunCreateAnnouncement(sendNow, btn) {
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ...'; }
  try {
    const body = {
      title: rbVal('rb-ann-title'),
      content: rbVal('rb-ann-content'),
      emoji: rbVal('rb-ann-emoji'),
      imageUrl: rbVal('rb-ann-image'),
      activate: !!sendNow,
    };
    if (!body.title.trim() && !body.content.trim()) { toast('اكتب عنوانًا أو محتوى أولًا', 'error'); return; }
    if (robrunAnnouncementEditing) {
      await api(`/api/robrun/announcements/${robrunAnnouncementEditing}`, { method: 'PUT', body: JSON.stringify(body) });
      if (sendNow) await api(`/api/robrun/announcements/${robrunAnnouncementEditing}/send`, { method: 'POST', body: JSON.stringify({}) });
      toast('تم تعديل الإعلان', 'success');
    } else {
      await api('/api/robrun/announcements', { method: 'POST', body: JSON.stringify(body) });
      toast(sendNow ? 'تم إظهار الإعلان في اللوحة' : 'تم حفظ الإعلان كمسودة', 'success');
    }
    robrunAnnouncementEditing = null;
    navigate('robrun-announcements');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

function robrunEditAnnouncement(id) {
  const row = robrunAnnouncementRows.find((a) => a.id === id);
  if (!row) return;
  robrunAnnouncementEditing = id;
  const set = (field, value) => { const el = document.getElementById(field); if (el) el.value = value || ''; };
  set('rb-ann-title', row.title);
  set('rb-ann-content', row.content);
  set('rb-ann-emoji', row.emoji);
  set('rb-ann-image', row.image_url);
  const note = document.getElementById('rb-ann-edit-note');
  if (note) note.textContent = `تعديل الإعلان #${id} — اضغط حفظ بعد الانتهاء.`;
  robrunAnnouncementPreview();
  document.getElementById('rb-ann-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function robrunCancelAnnouncementEdit() {
  robrunAnnouncementEditing = null;
  ['rb-ann-title', 'rb-ann-content', 'rb-ann-emoji', 'rb-ann-image'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const note = document.getElementById('rb-ann-edit-note');
  if (note) note.textContent = '';
  robrunAnnouncementPreview();
}

async function robrunSendAnnouncement(id) {
  try {
    await api(`/api/robrun/announcements/${id}/send`, { method: 'POST', body: JSON.stringify({}) });
    toast('تم عرض الإعلان في اللوحة', 'success');
    navigate('robrun-announcements');
  } catch (e) { toast(e.message, 'error'); }
}

async function robrunDeleteAnnouncement(id) {
  if (!(await confirmModal('حذف الإعلان', 'سيتم حذف الإعلان من السجل وإزالته من اللوحة إن كان ظاهرًا. هل تريد المتابعة؟'))) return;
  try {
    await api(`/api/robrun/announcements/${id}`, { method: 'DELETE' });
    toast('تم حذف الإعلان', 'success');
    navigate('robrun-announcements');
  } catch (e) { toast(e.message, 'error'); }
}

// ------------------------------------------------------------
// Robrun Wipe Manager
// ------------------------------------------------------------
async function pageRobrunWipe() {
  robrunClearTimers();
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل Wipe Manager...</div>';
  const data = await api('/api/robrun/wipe');
  const c = data.config;
  const logs = data.logs || [];
  contentArea.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">🧹 Robrun Wipe Manager</div>
        <div class="btn-row" style="margin:0"><button class="btn-secondary" onclick="navigate('robrun-wipe')">🔄 تحديث</button></div>
      </div>
      <div class="panel-desc">تنظيف محتوى القنوات المحددة فقط. لا تُحذف القنوات ولا صلاحياتها، ورسالة ROB RUN الرئيسية محمية. العمليات الحساسة تتطلب تأكيدًا صريحًا.</div>
      <div class="form-grid">
        <div class="rb-check-row">
          ${rbCheck('rb-w-enabled', 'تفعيل Wipe Manager', c.enabled)}
          ${rbCheck('rb-w-session-start', 'Wipe عند بدء جلسة', c.wipeOnSessionStart)}
          ${rbCheck('rb-w-session-end', 'Wipe عند انتهاء جلسة', c.wipeOnSessionEnd)}
          ${rbCheck('rb-w-protect', 'حماية رسالة ROB RUN', c.protectPanelMessage)}
        </div>
        <div class="form-row"><label>القنوات المحددة (Text / Forum)</label><select id="rb-w-channels" multiple size="8">${rbMultiChannelOptions(c.channelIds, [0, 5, 15])}</select></div>
        ${rbText('rb-w-interval', 'كل كم يوم؟', c.intervalDays, { type: 'number' })}
        <div class="form-row"><label>آخر Wipe / القادم</label><div class="hint">${c.lastWipeAt ? formatDate(c.lastWipeAt) : 'لم ينفذ بعد'} → ${c.nextWipeAt ? formatDate(c.nextWipeAt) : 'غير مجدول'}</div></div>
        <div class="rb-subtitle">رسالة بدء Wipe الجديد</div>
        <div class="rb-check-row">${rbCheck('rb-w-ann-enabled', 'إرسال الرسالة بعد نجاح Wipe', c.announcement.enabled)}</div>
        <div class="form-row"><label>قناة الرسالة</label><select id="rb-w-ann-channel">${rbChannelOptions(c.announcement.channelId, [0, 5], '— بدون —')}</select></div>
        ${rbText('rb-w-ann-title', 'العنوان', c.announcement.title, { max: 256 })}
        ${rbArea('rb-w-ann-text', 'النص التحفيزي', c.announcement.text, { max: 3900, rows: 3 })}
        ${rbText('rb-w-ann-emoji', 'الإيموجي', c.announcement.emoji, { max: 100 })}
        ${rbText('rb-w-ann-image', 'الصورة', c.announcement.imageUrl, { max: 2000 })}
        ${rbText('rb-w-ann-color', 'Accent Color', c.announcement.accentColor, { max: 7 })}
        ${rbText('rb-w-ann-footer', 'Footer', c.announcement.footer, { max: 200 })}
      </div>
      <div class="btn-row">
        <button class="btn-primary" onclick="robrunSaveWipe(this)">💾 حفظ الإعدادات</button>
        <button class="btn-secondary" onclick="robrunPreviewWipe(this)">👁️ معاينة القنوات</button>
        <button class="btn-danger" onclick="robrunRunWipe(this)">🧹 تنفيذ Wipe الآن</button>
      </div>
      <div id="rb-wipe-preview" style="margin-top:12px"></div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 سجل عمليات Wipe</div></div>
      ${logs.length === 0 ? '<div class="empty">لا توجد عمليات بعد.</div>' : `<table class="table"><thead><tr><th>#</th><th>السبب</th><th>القناة</th><th>النوع</th><th>محذوف</th><th>فاشل</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>
        ${logs.map((l) => `<tr><td>${l.id}</td><td>${escapeHtml(l.trigger)}</td><td><code>${escapeHtml(l.channel_id || '—')}</code></td><td>${escapeHtml(l.channel_type || '—')}</td><td>${l.deleted_count}</td><td>${l.failed_count}</td><td><span class="badge ${l.status === 'success' ? 'success' : l.status === 'partial' ? 'warn' : 'danger'}">${escapeHtml(l.status)}</span></td><td>${formatDate(l.created_at)}</td></tr>`).join('')}
      </tbody></table>`}
    </div>`;
}

function robrunWipeConfigFromForm() {
  return {
    enabled: rbChk('rb-w-enabled'),
    channelIds: rbMulti('rb-w-channels'),
    intervalDays: Number(rbVal('rb-w-interval')) || 7,
    wipeOnSessionStart: rbChk('rb-w-session-start'),
    wipeOnSessionEnd: rbChk('rb-w-session-end'),
    protectPanelMessage: rbChk('rb-w-protect'),
    announcement: {
      enabled: rbChk('rb-w-ann-enabled'),
      channelId: rbVal('rb-w-ann-channel'),
      title: rbVal('rb-w-ann-title'),
      text: rbVal('rb-w-ann-text'),
      emoji: rbVal('rb-w-ann-emoji'),
      imageUrl: rbVal('rb-w-ann-image'),
      accentColor: rbVal('rb-w-ann-color'),
      footer: rbVal('rb-w-ann-footer'),
    },
  };
}

async function robrunSaveWipe(btn) {
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ الحفظ...'; }
  try {
    await api('/api/robrun/wipe', { method: 'PUT', body: JSON.stringify({ config: robrunWipeConfigFromForm() }) });
    toast('تم حفظ إعدادات Wipe', 'success');
    navigate('robrun-wipe');
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = orig; } }
}

async function robrunPreviewWipe(btn) {
  const box = document.getElementById('rb-wipe-preview');
  if (box) box.innerHTML = '<div class="loader">جارٍ الفحص...</div>';
  try {
    const res = await api('/api/robrun/wipe/preview');
    if (!box) return;
    box.innerHTML = res.channels.length === 0
      ? '<div class="hint">لا توجد قنوات محددة.</div>'
      : `<table class="table"><thead><tr><th>القناة</th><th>ID</th><th>النوع</th><th>موجودة</th><th>متوقع حذفه</th><th>حماية اللوحة</th></tr></thead><tbody>
          ${res.channels.map((ch) => `<tr><td>#${escapeHtml(ch.name)}</td><td><code>${escapeHtml(ch.id)}</code></td><td>${escapeHtml(ch.type)}</td><td>${ch.exists ? '✅' : '❌'}</td><td>${escapeHtml(ch.expected || '—')}</td><td>${ch.protectedPanel ? '🛡️' : '—'}</td></tr>`).join('')}
        </tbody></table>`;
  } catch (e) {
    if (box) box.innerHTML = `<div class="panel-desc" style="color:var(--danger)">${escapeHtml(e.message)}</div>`;
  }
}

async function robrunRunWipe(btn) {
  if (!(await confirmModal('تنفيذ Wipe الآن', 'سيتم حذف محتوى القنوات المحددة نهائيًا (مع حماية رسالة ROB RUN). هل أنت متأكد؟'))) return;
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'جارٍ التنفيذ...'; }
  try {
    const res = await api('/api/robrun/wipe/run', { method: 'POST', body: JSON.stringify({ confirm: true }) });
    toast(`Wipe: ${res.result.deleted} عنصر محذوف، ${res.result.failed} فشل`, res.result.ok ? 'success' : 'error');
    navigate('robrun-wipe');
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = orig; } }
}

// ============================================================
// Server Intelligence — Chart Helpers (Canvas)
// ============================================================

function $canvas(id) { return document.getElementById(id); }

function drawLineChart(canvasId, labels, series, options = {}) {
  const canvas = $canvas(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const padding = { top: 20, right: 10, bottom: 30, left: 40 };
  const chartW = w - padding.left - padding.right;
  const chartH = h - padding.top - padding.bottom;

  ctx.clearRect(0, 0, w, h);

  const allValues = series.flatMap(s => s.values);
  const maxVal = Math.max(...allValues, 1);
  const minVal = Math.min(...allValues, 0);

  const gridColor = 'rgba(195, 195, 195, 0.15)';
  const textColor = 'rgba(195, 195, 195, 0.6)';

  // Grid lines
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const y = padding.top + (chartH / 5) * i;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(w - padding.right, y);
    ctx.stroke();
  }

  // Draw lines
  const colors = ['#c3c3c3', '#8e8e8e', '#22c55e', '#ef4444', '#f59e0b'];
  series.forEach((s, si) => {
    const color = colors[si % colors.length] || '#c3c3c3';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    s.values.forEach((v, i) => {
      const x = padding.left + (chartW / (labels.length - 1)) * i;
      const y = padding.top + chartH - ((v - minVal) / (maxVal - minVal || 1)) * chartH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points
    ctx.fillStyle = color;
    s.values.forEach((v, i) => {
      const x = padding.left + (chartW / (labels.length - 1)) * i;
      const y = padding.top + chartH - ((v - minVal) / (maxVal - minVal || 1)) * chartH;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  });

  // Labels
  ctx.fillStyle = textColor;
  ctx.font = '11px Tajawal, Inter, sans-serif';
  ctx.textAlign = 'center';
  labels.forEach((label, i) => {
    const x = padding.left + (chartW / (labels.length - 1)) * i;
    ctx.fillText(label, x, h - 8);
  });

  // Legend
  ctx.textAlign = 'right';
  series.forEach((s, si) => {
    const color = colors[si % colors.length] || '#c3c3c3';
    ctx.fillStyle = color;
    ctx.fillText(s.label, w - padding.right - 10, padding.top + si * 16 + 14);
  });
}

function drawBarChart(canvasId, items, options = {}) {
  const canvas = $canvas(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const padding = { top: 10, right: 10, bottom: 30, left: 50 };
  const chartW = w - padding.left - padding.right;
  const chartH = h - padding.top - padding.bottom;

  ctx.clearRect(0, 0, w, h);

  const maxVal = Math.max(...items.map(i => i.value), 1);
  const barW = chartW / items.length * 0.6;
  const gap = chartW / items.length * 0.4;

  // Grid
  ctx.strokeStyle = 'rgba(195, 195, 195, 0.15)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padding.top + (chartH / 4) * i;
    ctx.beginPath();
    ctx.moveTo(padding.left, y);
    ctx.lineTo(w - padding.right, y);
    ctx.stroke();
  }

  // Bars
  items.forEach((item, i) => {
    const x = padding.left + gap / 2 + (chartW / items.length) * i;
    const barH = (item.value / maxVal) * chartH;
    const y = padding.top + chartH - barH;

    ctx.fillStyle = i === 0 ? '#c3c3c3' : 'rgba(195, 195, 195, 0.6)';
    ctx.fillRect(x, y, barW, barH);

    // Value label
    ctx.fillStyle = '#c3c3c3';
    ctx.font = '11px Tajawal, Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(item.value, x + barW / 2, y - 6);
  });

  // X labels
  ctx.fillStyle = 'rgba(195, 195, 195, 0.6)';
  ctx.font = '11px Tajawal, Inter, sans-serif';
  ctx.textAlign = 'center';
  items.forEach((item, i) => {
    const x = padding.left + gap / 2 + barW / 2 + (chartW / items.length) * i;
    const label = item.label.length > 15 ? item.label.slice(0, 15) + '…' : item.label;
    ctx.fillText(label, x, h - 8);
  });
}

function drawHeatmap(canvasId, days, maxCount, options = {}) {
  const canvas = $canvas(canvasId);
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const padding = { top: 10, right: 10, bottom: 40, left: 60 };
  const cellW = (w - padding.left - padding.right) / 24;
  const cellH = (h - padding.top - padding.bottom) / days.length;

  ctx.clearRect(0, 0, w, h);

  // Day labels
  ctx.fillStyle = 'rgba(195, 195, 195, 0.6)';
  ctx.font = '12px Tajawal, Inter, sans-serif';
  ctx.textAlign = 'right';
  days.forEach((day, di) => {
    ctx.fillText(day.day, padding.left - 8, padding.top + di * cellH + cellH / 2 + 4);
  });

  // Hour labels (bottom)
  ctx.textAlign = 'center';
  [0, 6, 12, 18, 23].forEach(hour => {
    const x = padding.left + hour * cellW + cellW / 2;
    ctx.fillText(String(hour), x, h - 8);
  });

  // Heat cells
  days.forEach((day, di) => {
    day.hours.forEach(hour => {
      const x = padding.left + hour.hour * cellW;
      const y = padding.top + di * cellH;
      const intensity = maxCount > 0 ? hour.count / maxCount : 0;
      const alpha = 0.08 + intensity * 0.85;
      ctx.fillStyle = `rgba(195, 195, 195, ${alpha})`;
      ctx.fillRect(x, y, cellW - 1, cellH - 1);
    });
  });
}

// ============================================================
// Server Intelligence — Page Renderer
// ============================================================

async function pageIntelligence() {
  const period = localStorage.getItem('intelligence_period') || '7d';
  const now = new Date();
  let from, to;
  if (period === '24h') { from = new Date(now - 86400000).toISOString().slice(0, 10); to = now.toISOString().slice(0, 10); }
  else if (period === '7d') { from = new Date(now - 7 * 86400000).toISOString().slice(0, 10); to = now.toISOString().slice(0, 10); }
  else if (period === '30d') { from = new Date(now - 30 * 86400000).toISOString().slice(0, 10); to = now.toISOString().slice(0, 10); }
  else if (period === '90d') { from = new Date(now - 90 * 86400000).toISOString().slice(0, 10); to = now.toISOString().slice(0, 10); }
  else { from = new Date(now - 7 * 86400000).toISOString().slice(0, 10); to = now.toISOString().slice(0, 10); }

  contentArea.innerHTML = `
    <div class="intel-header">
      <div class="intel-server-info">
        <div class="intel-server-avatar" id="intel-server-avatar">🏠</div>
        <div class="intel-server-text">
          <div class="intel-server-name" id="intel-server-name">جاري التحميل...</div>
          <div class="intel-server-id" id="intel-server-id">—</div>
        </div>
        <div class="intel-status" id="intel-status">
          <div class="intel-dot"></div>
          <div class="intel-status-text">جارٍ جمع البيانات...</div>
        </div>
      </div>
      <div class="intel-period-selector">
        <button class="period-btn ${period === '24h' ? 'active' : ''}" data-period="24h">آخر 24 ساعة</button>
        <button class="period-btn ${period === '7d' ? 'active' : ''}" data-period="7d">آخر 7 أيام</button>
        <button class="period-btn ${period === '30d' ? 'active' : ''}" data-period="30d">آخر 30 يوماً</button>
        <button class="period-btn ${period === '90d' ? 'active' : ''}" data-period="90d">آخر 90 يوماً</button>
      </div>
    </div>

    <div class="intel-overview-cards">
      <div class="intel-card">
        <div class="intel-card-label">إجمالي الأعضاء</div>
        <div class="intel-card-value" id="intel-total-members">—</div>
        <div class="intel-card-sub" id="intel-total-members-sub">—</div>
      </div>
      <div class="intel-card">
        <div class="intel-card-label">انضم اليوم</div>
        <div class="intel-card-value" id="intel-today-joined">—</div>
        <div class="intel-card-sub" id="intel-today-joined-sub">—</div>
      </div>
      <div class="intel-card">
        <div class="intel-card-label">غادر اليوم</div>
        <div class="intel-card-value" id="intel-today-left">—</div>
        <div class="intel-card-sub" id="intel-today-left-sub">—</div>
      </div>
      <div class="intel-card">
        <div class="intel-card-label">صافي النمو</div>
        <div class="intel-card-value" id="intel-net-growth">—</div>
        <div class="intel-card-sub" id="intel-net-growth-sub">—</div>
      </div>
      <div class="intel-card">
        <div class="intel-card-label">إجمالي الرسائل</div>
        <div class="intel-card-value" id="intel-total-messages">—</div>
        <div class="intel-card-sub" id="intel-total-messages-sub">—</div>
      </div>
    </div>

    <div class="intel-grid">
      <div class="intel-panel intel-panel-wide">
        <div class="intel-panel-header">
          <div class="intel-panel-title">📈 نمو الأعضاء</div>
          <div class="intel-period-comparison">
            <span class="comp-badge" id="intel-growth-comparison">—</span>
          </div>
        </div>
        <div class="intel-chart-container">
          <canvas id="intel-member-growth-chart" width="700" height="240"></canvas>
        </div>
        <div class="intel-chart-legend" id="intel-member-growth-legend"></div>
      </div>

      <div class="intel-panel">
        <div class="intel-panel-header">
          <div class="intel-panel-title">💬 أكثر القنوات نشاطاً</div>
        </div>
        <div class="intel-chart-container">
          <canvas id="intel-channel-activity-chart" width="400" height="300"></canvas>
        </div>
        <div class="intel-channel-list" id="intel-channel-list"></div>
      </div>

      <div class="intel-panel intel-panel-wide">
        <div class="intel-panel-header"><div class="intel-panel-title">🔥 خريطة نشاط المجتمع</div></div>
        <div class="intel-chart-container intel-heatmap-container">
          <canvas id="intel-activity-heatmap" width="700" height="200"></canvas>
        </div>
        <div class="intel-heatmap-summary">
          <div class="intel-h-summary-item">
            <div class="intel-h-label">أكثر يوم نشاطاً</div>
            <div class="intel-h-value" id="intel-h-most-day">—</div>
          </div>
          <div class="intel-h-summary-item">
            <div class="intel-h-label">أكثر ساعة نشاطاً</div>
            <div class="intel-h-value" id="intel-h-most-hour">—</div>
          </div>
          <div class="intel-h-summary-item">
            <div class="intel-h-label">أQuietest Period</div>
            <div class="intel-h-value" id="intel-h-quietest">—</div>
          </div>
        </div>
      </div>

      <div class="intel-panel">
        <div class="intel-panel-header"><div class="intel-panel-title">🎭 تحليل الرولات</div></div>
        <div class="intel-role-list" id="intel-role-list"></div>
      </div>

      <div class="intel-panel intel-panel-wide">
        <div class="intel-panel-header">
          <div class="intel-panel-title">📊 مقارنة الأداء الأسبوعي</div>
        </div>
        <div class="intel-comparison-table" id="intel-comparison-table"></div>
      </div>

      <div class="intel-panel intel-panel-wide">
        <div class="intel-panel-header">
          <div class="intel-panel-title">📋 التقارير الأسبوعية</div>
          <div class="intel-reports-actions">
            <button class="btn-secondary" id="intel-generate-report">إنشاء تقرير الآن</button>
            <button class="btn-secondary" id="intel-report-settings">إعدادات الجدولة</button>
          </div>
        </div>
        <div class="intel-reports-list" id="intel-reports-list"></div>
      </div>
    </div>
  `;

  // Period selector handlers
  document.querySelectorAll('.period-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      localStorage.setItem('intelligence_period', btn.dataset.period);
      pageIntelligence();
    });
  });

  try {
    const [overview, growth, channels, heatmap, roles, comparison, reports, settings] = await Promise.all([
      api(`/api/intelligence/overview`),
      api(`/api/intelligence/member-growth?from=${from}&to=${to}`),
      api(`/api/intelligence/channel-activity?from=${from}&to=${to}`),
      api(`/api/intelligence/activity-heatmap?from=${from}&to=${to}`),
      api(`/api/intelligence/role-analytics?from=${from}&to=${to}`),
      api(`/api/intelligence/weekly-comparison`),
      api(`/api/intelligence/reports`),
      api(`/api/intelligence/settings`),
    ]);

    // Header
    if (overview.available) {
      const g = overview.guild;
      document.getElementById('intel-server-name').textContent = g.name || 'Blade X';
      document.getElementById('intel-server-id').textContent = g.id;
      const avatar = g.icon ? g.icon : null;
      const avatarEl = document.getElementById('intel-server-avatar');
      if (avatar) { avatarEl.innerHTML = `<img src="${g.icon}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`; }
      document.getElementById('intel-status').querySelector('.intel-status-text').textContent = overview.available ? 'البوت متصل وجمع البيانات نشط' : 'البوت غير متصل';
      document.getElementById('intel-status').classList.toggle('intel-status-online', overview.available);
    }

    // Overview cards
    document.getElementById('intel-total-members').textContent = overview.counts?.members ?? '—';
    document.getElementById('intel-total-members-sub').textContent = `${overview.counts?.humans ?? 0} بشر · ${overview.counts?.bots ?? 0} بوت`;
    document.getElementById('intel-today-joined').textContent = overview.today?.joined ?? '—';
    document.getElementById('intel-today-left').textContent = overview.today?.left ?? '—';
    const net = (overview.today?.joined ?? 0) - (overview.today?.left ?? 0);
    document.getElementById('intel-net-growth').textContent = net >= 0 ? `+${net}` : net.toString();
    document.getElementById('intel-net-growth').classList.toggle('intel-positive', net >= 0);

    // Member growth chart
    const growthLabels = growth.snapshots.map(s => s.date);
    drawLineChart('intel-member-growth-chart', growthLabels, [
      { label: 'انضم', values: growth.snapshots.map(s => s.joined), color: '#22c55e' },
      { label: 'غادر', values: growth.snapshots.map(s => s.left), color: '#ef4444' },
      { label: 'صافي', values: growth.snapshots.map(s => s.net), color: '#c3c3c3' },
    ]);
    const legendHtml = ['انضم', 'غادر', 'صافي'].map((l, i) => {
      const c = ['#22c55e', '#ef4444', '#c3c3c3'][i];
      return `<span class="intel-legend-item"><span class="intel-legend-dot" style="background:${c}"></span>${l}</span>`;
    }).join('');
    document.getElementById('intel-member-growth-legend').innerHTML = legendHtml;

    // Growth comparison badge
    const compEl = document.getElementById('intel-growth-comparison');
    if (comparison.metrics) {
      const netMetric = comparison.metrics.find(m => m.key === 'net');
      if (netMetric) {
        const dir = netMetric.direction === 'up' ? '↑' : netMetric.direction === 'down' ? '↓' : '→';
        compEl.innerHTML = `مقارنة بالأسبوع الماضي: ${dir} ${Math.abs(netMetric.change ?? 0)} (${netMetric.pct ?? 0}%)`;
        compEl.className = `comp-badge comp-${netMetric.status}`;
      }
    }

    // Channel activity
    drawBarChart('intel-channel-activity-chart', channels.channels?.map((c, i) => ({
      label: c.channelName,
      value: c.messageCount,
    })) || []);
    const channelList = document.getElementById('intel-channel-list');
    channelList.innerHTML = (channels.channels || []).map(c => `
      <div class="intel-channel-item">
        <div class="intel-channel-rank">#${c.rank}</div>
        <div class="intel-channel-name">${escapeHtml(c.channelName)}</div>
        <div class="intel-channel-bar">
          <div class="intel-channel-bar-fill" style="width:${c.percentage}%"></div>
        </div>
        <div class="intel-channel-count">${c.messageCount} رسالة</div>
      </div>
    `).join('');

    // Heatmap
    drawHeatmap('intel-activity-heatmap', heatmap.days || [], heatmap.maxCount || 1);
    document.getElementById('intel-h-most-day').textContent = heatmap.mostActiveDay || '—';
    document.getElementById('intel-h-most-hour').textContent = heatmap.mostActiveHour !== null ? `${heatmap.mostActiveHour}:00` : '—';
    document.getElementById('intel-h-quietest').textContent = heatmap.quietestHour !== null ? `${heatmap.quietestHour}:00` : '—';

    // Role analytics
    const roleList = document.getElementById('intel-role-list');
    const topRoles = (roles.roles || []).slice(0, 8);
    roleList.innerHTML = topRoles.map(r => `
      <div class="intel-role-item">
        <div class="intel-role-color" style="background:#${r.color.toString(16).padStart(6, '0') || '#c3c3c3'}"></div>
        <div class="intel-role-info">
          <div class="intel-role-name">${escapeHtml(r.roleName)}</div>
          <div class="intel-role-stat">${r.memberCount} عضو · ${r.percentage}%</div>
        </div>
        <div class="intel-role-count">${r.memberCount}</div>
      </div>
    `).join('');

    // Weekly comparison
    const compTable = document.getElementById('intel-comparison-table');
    compTable.innerHTML = `
      <table class="table intel-comparison-table">
        <thead><tr><th>المؤشر</th><th>هذا الأسبوع</th><th>الأسبوع الماضي</th><th>التغير</th><th>النسبة</th><th>الاتجاه</th></tr></thead>
        <tbody>
          ${comparison.metrics?.map(m => `
            <tr>
              <td>${escapeHtml(m.label)}</td>
              <td>${m.this}</td>
              <td>${m.last}</td>
              <td class="intel-comp-change ${m.direction}">${m.change > 0 ? '+' : ''}${m.change}</td>
              <td>${m.pct !== null ? m.pct + '%' : 'بيانات جديدة'}</td>
              <td><span class="intel-dir-${m.direction}">${m.direction === 'up' ? '↑' : m.direction === 'down' ? '↓' : '→'}</span></td>
            </tr>
          `).join('') ?? ''}
        </tbody>
      </table>
    `;

    // Reports list
    const reportsList = document.getElementById('intel-reports-list');
    if (reports.length === 0) {
      reportsList.innerHTML = '<div class="empty">لا توجد تقارير أسبوعية بعد. اضغط "إنشاء تقرير الآن" لإنشاء أول تقرير.</div>';
    } else {
      reportsList.innerHTML = reports.map(r => {
        const rd = typeof r.report_data === 'string' ? JSON.parse(r.report_data) : r.report_data;
        return `
          <div class="intel-report-item">
            <div class="intel-report-header">
              <div class="intel-report-week">الأسبوع ${r.week_start} → ${r.week_end}</div>
              <div class="intel-report-date">${formatDate(r.generated_at)}</div>
            </div>
            <div class="intel-report-stats">
              <div class="intel-report-stat">
                <div class="intel-report-stat-value">${rd.overview?.totalMembers ?? '—'}</div>
                <div class="intel-report-stat-label">إجمالي الأعضاء</div>
              </div>
              <div class="intel-report-stat">
                <div class="intel-report-stat-value">${rd.growth?.totalJoined ?? '—'}</div>
                <div class="intel-report-stat-label">انضموا هذا الأسبوع</div>
              </div>
              <div class="intel-report-stat">
                <div class="intel-report-stat-value">${rd.growth?.totalLeft ?? '—'}</div>
                <div class="intel-report-stat-label">غادروا هذا الأسبوع</div>
              </div>
              <div class="intel-report-stat">
                <div class="intel-report-stat-value">${rd.channels?.totalMessages ?? '—'}</div>
                <div class="intel-report-stat-label">إجمالي الرسائل</div>
              </div>
            </div>
            <div class="intel-report-actions">
              <button class="btn-secondary intel-view-report" data-week="${r.week_start}">عرض التفاصيل</button>
              <button class="btn-danger-ghost intel-delete-report" data-week="${r.week_start}">حذف</button>
            </div>
          </div>
        `;
      }).join('');

      document.querySelectorAll('.intel-delete-report').forEach(btn => {
        btn.addEventListener('click', async () => {
          const week = btn.dataset.week;
          if (!confirm('هل أنت متأكد من حذف هذا التقرير؟')) return;
          try {
            await api(`/api/intelligence/reports/${week}`, { method: 'DELETE' });
            pageIntelligence();
          } catch (e) { toast(`فشل الحذف: ${e.message}`, 'error'); }
        });
      });
    }

    // Generate report button
    document.getElementById('intel-generate-report').addEventListener('click', async () => {
      try {
        const result = await api('/api/intelligence/reports/generate', { method: 'POST' });
        toast(result.alreadyExists ? 'تقرير هذا الأسبوع موجود بالفعل' : 'تم إنشاء التقرير بنجاح', 'success');
        pageIntelligence();
      } catch (e) { toast(`فشل الإنشاء: ${e.message}`, 'error'); }
    });

    // Settings button
    document.getElementById('intel-report-settings').addEventListener('click', () => {
      const s = settings;
      const enabled = confirm(`إعدادات التقارير الأسبوعية:\nالحالي: ${s.enabled ? 'مفعل' : 'معطل'}\nاليوم: ${s.day}\nالوقت: ${s.time}\nالمنطقة الزمنية: ${s.timezone}\n\nهل تريد تفعيل/تعطيل التقارير الأسبوعية؟`);
      api('/api/intelligence/settings', {
        method: 'POST',
        body: JSON.stringify({
          enabled: !s.enabled,
          day: s.day,
          time: s.time,
          timezone: s.timezone,
          keepReports: s.keepReports,
        }),
      }).then(() => toast('تم تحديث الإعدادات', 'success')).catch(e => toast(`فشل: ${e.message}`, 'error'));
    });

    // Draw charts after DOM is ready
    setTimeout(() => {
      drawLineChart('intel-member-growth-chart', growthLabels, [
        { label: 'انضم', values: growth.snapshots.map(s => s.joined), color: '#22c55e' },
        { label: 'غادر', values: growth.snapshots.map(s => s.left), color: '#ef4444' },
        { label: 'صافي', values: growth.snapshots.map(s => s.net), color: '#c3c3c3' },
      ]);
      drawBarChart('intel-channel-activity-chart', (channels.channels || []).map((c, i) => ({
        label: c.channelName,
        value: c.messageCount,
      })));
      drawHeatmap('intel-activity-heatmap', heatmap.days || [], heatmap.maxCount || 1);
    }, 100);

  } catch (e) {
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ فشل تحميل بيانات الذكاء الاصطناعي</div></div>
        <div class="panel-desc">${escapeHtml(e?.message || 'خطأ غير معروف')}</div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('intelligence')">🔄 إعادة المحاولة</button></div>
      </div>`;
  }
}

// ============================================================
// Database Usage Monitor — 섹션 기본 (카드 + 진행 바 + 알림)
// ============================================================
async function pageDbUsage() {
  let data;
  try { data = await api('/api/db/usage'); }
  catch (e) {
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ فشل تحميل بيانات قاعدة البيانات</div></div>
        <div class="panel-desc">${escapeHtml(e.message)}</div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('dbusage')">🔄 إعادة المحاولة</button></div>
      </div>`;
    return;
  }

  const configured = data.configured === true;
  const available = data.available === true;
  const s = data.storage ?? {};
  const r = data.rowsRead ?? {};
  const w = data.rowsWritten ?? {};
  const sy = data.syncUsage ?? {};
  const plan = data.plan ?? {};
  const billing = data.billing ?? {};
  const health = data.health ?? {};

  const statusChip = (status, label) => {
    const cls = { ok: 'success', info: 'info', warn: 'warn', critical: 'danger', unavailable: 'muted' }[status] ?? 'muted';
    return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
  };

  const metricCard = (icon, title, usedText, limitText, usedPercent, remainingText, status, statusLabel, sub) => {
    const pct = usedPercent == null ? 0 : usedPercent;
    return `
      <div class="card db-metric-card">
        <div class="label">${icon} ${escapeHtml(title)}</div>
        <div class="value">${escapeHtml(usedText)} <span style="font-size:14px;font-weight:600;color:var(--text-dim)">/ ${escapeHtml(limitText)}</span></div>
        <div class="sub">${escapeHtml(sub || '')}</div>
        <div class="db-progress-wrap" style="margin-top:10px">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-dim);margin-bottom:4px">
            <span>المستخدم</span><span>النسبة</span><span>المتبقي</span>
          </div>
          <div class="db-progress-track">
            <div class="db-progress-fill db-${status}" style="width:${pct}%"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-top:6px;font-variant-numeric:tabular-nums">
            <span style="color:#fff;font-weight:700">${escapeHtml(usedText)}</span>
            <span style="color:var(--text-dim)">${pct}%</span>
            <span style="color:var(--text-dim)">${escapeHtml(remainingText)}</span>
          </div>
          <div style="margin-top:4px">${statusChip(status, statusLabel)}</div>
        </div>
      </div>`;
  };

  contentArea.innerHTML = `
    <div class="grid">
      ${metricCard('💾', 'التخزين (Storage)', s.usedText ?? 'N/A', s.limitText ?? 'N/A', s.usedPercent, s.remainingText ?? 'N/A', s.status ?? 'unavailable', s.statusLabel ?? 'غير متاح', 'مساحة التخزين الحالية المستهلكة (ليست عداداً شهرياً)')}
      ${metricCard('📖', 'Rows Read', r.usedText ?? 'N/A', r.limitText ?? 'N/A', r.usedPercent, r.remainingText ?? 'N/A', r.status ?? 'unavailable', r.statusLabel ?? 'غير متاح', 'الاستهلاك الحالي في دورة الفوترة')}
      ${metricCard('✍️', 'Rows Written', w.usedText ?? 'N/A', w.limitText ?? 'N/A', w.usedPercent, w.remainingText ?? 'N/A', w.status ?? 'unavailable', w.statusLabel ?? 'غير متاح', 'عمليات الكتابة خلال دورة الفوترة الحالية')}
      ${metricCard('🔄', 'استخدام المزامنة (Sync)', sy.usedText ?? 'N/A', sy.limitText ?? 'N/A', sy.usedPercent, sy.remainingText ?? 'N/A', sy.status ?? 'unavailable', sy.statusLabel ?? 'غير متاح', 'مقدار المزامنة الفعلية والمتبقي')}
    </div>

    <div class="panel db-plan-panel">
      <div class="panel-header"><div class="panel-title">📋 خطة Turso الحالية</div></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
        <div class="card"><div class="label">الخطة الحالية</div><div class="value" style="font-size:18px">${escapeHtml(plan.name ?? 'غير متاح')}</div><div class="sub">${escapeHtml(plan.type ?? '—')}${billing.timeline ? ` · ${billing.timeline}` : ''}</div></div>
        <div class="card"><div class="label">بداية دورة الفوترة</div><div class="value">${billing.cycleStart ? formatDateDb(billing.cycleStart) : 'غير متاح'}</div><div class="sub">${billing.cycleStart ? 'تاريخ البدء' : 'Turso API لا توضح تواريخ الدورة مباشرة · type: ' + escapeHtml(billing.timeline || '—')}</div></div>
        <div class="card"><div class="label">نهاية دورة الفوترة</div><div class="value">${billing.cycleEnd ? formatDateDb(billing.cycleEnd) : 'غير متاح'}</div><div class="sub">${billing.cycleEnd ? 'تاريخ الانتهاء' : 'يتم التعيين تلقائياً في بداية كل فترة فوترة'}</div></div>
        <div class="card"><div class="label">أيام متبقية</div><div class="value">${billing.daysRemaining != null ? billing.daysRemaining : '—'}</div><div class="sub">يوم</div></div>
        <div class="card"><div class="label">آخر تحديث للاستخدام</div><div class="value">${usageAgo(data.fetchedAt)}</div><div class="sub">آخر تحديث</div></div>
        <div class="card"><div class="label">حالة الاتصال</div><div class="value">${health.connected ? 'متصل' : 'غير متاح'}</div><div class="sub">${health.responseTimeMs != null ? `استجابة ${health.responseTimeMs}ms` : '—'}</div></div>
      </div>
      <div class="btn-row" style="margin-top:14px">
        <button class="btn-primary" onclick="refreshDbUsage()">🔄 تحديث الآن</button>
        <button class="btn-secondary" onclick="navigate('dbanalytics')">📊 صفحة التفاصيل (التحليلات)</button>
        ${configured ? '' : `<button class="btn-secondary" onclick="showDbSetupHint()">ℹ️ إعداد الاتصال بـ Turso</button>`}
      </div>
      ${!billing.cycleStart && !billing.cycleEnd ? `<div class="db-hint" style="margin-top:12px;font-size:12px;color:var(--text-mute)">⚠️ تواريخ بداية ونهاية دورة الفوترة غير متوفرة من Turso Platform API مباشرة — يتم عرض نوع الاشتراك (${escapeHtml(billing.timeline || '—')}) بدلاً من تواريخ افتراضية. جميع الأرقام الأخرى مستمدة من Turso رسمياً.</div>` : ''}
      <div class="db-hint" style="margin-top:12px;font-size:12px;color:var(--text-mute)">
        جميع الأرقام مستمدة مباشرة من Turso Platform API. إذا ظهر "غير متاح"، يرجى إعداد متغيرات TURSO_API_TOKEN و TURSO_ORGANIZATION في الخادم.
      </div>
    </div>

    ${available ? `
    <div class="panel db-alerts-panel">
      <div class="panel-header"><div class="panel-title">⚠️ تنبيهات الاقتراب من الحدود</div></div>
      <div class="empty">لا توجد تنبيهات نشطة حالياً (جميع المستويات ضمن الحدود الطبيعية).</div>
    </div>` : ''}
  `;
  startDbAutoRefresh();
}

function formatDateDb(iso) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleString('ar', { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; }
}
function usageAgo(ts) {
  if (!ts) return 'غير متاح';
  const sec = Math.floor((Date.now() - Number(ts)) / 1000);
  if (sec < 60) return 'لحظات مضت';
  const min = Math.floor(sec / 60);
  if (min < 60) return `منذ ${min} دقيقة`;
  const h = Math.floor(min / 60);
  return `منذ ${h} ساعة`;
}

let dbAutoRefreshTimer = null;

async function refreshDbUsage() {
  try {
    const data = await api('/api/db/usage/refresh', { method: 'POST' });
    toast(data.available ? '✅ تم تحديث بيانات الاستخدام من Turso' : '⚠️ التحديث مكتمل ولكن بيانات Turso غير متاحة', data.available ? 'success' : 'info');
    navigate('dbusage');
  } catch (e) { toast('❌ فشل التحديث: ' + e.message, 'error'); }
}

function startDbAutoRefresh() {
  if (dbAutoRefreshTimer) clearInterval(dbAutoRefreshTimer);
  dbAutoRefreshTimer = setInterval(async () => {
    if (currentSection !== 'dbusage') return;
    try {
      const data = await api('/api/db/usage');
      if (data.available === true) navigate('dbusage');
    } catch { /* silent — المراقبة لا يجب أن تعطل الصفحة */ }
  }, 5 * 60 * 1000);
}

function stopDbAutoRefresh() {
  if (dbAutoRefreshTimer) { clearInterval(dbAutoRefreshTimer); dbAutoRefreshTimer = null; }
}

function showDbSetupHint() {
  toast('أضف TURSO_API_TOKEN و TURSO_ORGANIZATION إلى .env وأعِد تشغيل البوت.', 'info');
}

// ============================================================
// Database Usage Monitor — صفحة التفاصيل (التحليلات)
// ============================================================
async function pageDbAnalytics() {
  let usage, trends, settings;
  try {
    [usage, trends, settings] = await Promise.all([
      api('/api/db/usage'),
      api('/api/db/usage/trends?period=7d'),
      api('/api/db/usage/settings'),
    ]);
  } catch (e) {
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ فشل تحميل صفحة التفاصيل</div></div>
        <div class="panel-desc">${escapeHtml(e.message)}</div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('dbanalytics')">🔄 إعادة المحاولة</button></div>
      </div>`;
    return;
  }

  const available = usage.available === true;
  const s = usage.storage ?? {};
  const r = usage.rowsRead ?? {};
  const w = usage.rowsWritten ?? {};
  const sy = usage.syncUsage ?? {};
  const plan = usage.plan ?? {};
  const billing = usage.billing ?? {};
  const health = usage.health ?? {};

  const statusChip = (status, label) => {
    const cls = { ok: 'success', info: 'info', warn: 'warn', critical: 'danger', unavailable: 'muted' }[status] ?? 'muted';
    return `<span class="badge ${cls}">${escapeHtml(label)}</span>`;
  };

  // ملخص الاستخدام
  let overviewHtml = `
    <div class="grid">
      <div class="card db-metric-card">
        <div class="label">💾 التخزين</div>
        <div class="value">${s.usedText ?? 'N/A'} <span style="font-size:14px;font-weight:600;color:var(--text-dim)">/ ${s.limitText ?? 'N/A'}</span></div>
        <div class="sub">المتبقي: ${s.remainingText ?? 'N/A'}</div>
        <div class="db-progress-wrap" style="margin-top:8px">
          <div class="db-progress-track"><div class="db-progress-fill db-${s.status ?? 'unavailable'}" style="width:${s.usedPercent ?? 0}%"></div></div>
          <div style="margin-top:4px">${statusChip(s.status ?? 'unavailable', s.statusLabel ?? 'غير متاح')}</div>
        </div>
      </div>
      <div class="card db-metric-card">
        <div class="label">📖 Rows Read</div>
        <div class="value">${r.usedText ?? 'N/A'} <span style="font-size:14px;font-weight:600;color:var(--text-dim)">/ ${r.limitText ?? 'N/A'}</span></div>
        <div class="sub">المتبقي: ${r.remainingText ?? 'N/A'}</div>
        <div class="db-progress-wrap" style="margin-top:8px">
          <div class="db-progress-track"><div class="db-progress-fill db-${r.status ?? 'unavailable'}" style="width:${r.usedPercent ?? 0}%"></div></div>
          <div style="margin-top:4px">${statusChip(r.status ?? 'unavailable', r.statusLabel ?? 'غير متاح')}</div>
        </div>
      </div>
      <div class="card db-metric-card">
        <div class="label">✍️ Rows Written</div>
        <div class="value">${w.usedText ?? 'N/A'} <span style="font-size:14px;font-weight:600;color:var(--text-dim)">/ ${w.limitText ?? 'N/A'}</span></div>
        <div class="sub">المتبقي: ${w.remainingText ?? 'N/A'}</div>
        <div class="db-progress-wrap" style="margin-top:8px">
          <div class="db-progress-track"><div class="db-progress-fill db-${w.status ?? 'unavailable'}" style="width:${w.usedPercent ?? 0}%"></div></div>
          <div style="margin-top:4px">${statusChip(w.status ?? 'unavailable', w.statusLabel ?? 'غير متاح')}</div>
        </div>
      </div>
      <div class="card db-metric-card">
        <div class="label">🔄 Sync Usage</div>
        <div class="value">${sy.usedText ?? 'N/A'} <span style="font-size:14px;font-weight:600;color:var(--text-dim)">/ ${sy.limitText ?? 'N/A'}</span></div>
        <div class="sub">المتبقي: ${sy.remainingText ?? 'N/A'}</div>
        <div class="db-progress-wrap" style="margin-top:8px">
          <div class="db-progress-track"><div class="db-progress-fill db-${sy.status ?? 'unavailable'}" style="width:${sy.usedPercent ?? 0}%"></div></div>
          <div style="margin-top:4px">${statusChip(sy.status ?? 'unavailable', sy.statusLabel ?? 'غير متاح')}</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header"><div class="panel-title">📋 الخطة ودورة الفوترة</div></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        <div class="card"><div class="label">الخطة الحالية</div><div class="value" style="font-size:17px">${escapeHtml(plan.name ?? 'غير متاح')}</div><div class="sub">${escapeHtml(plan.type ?? '—')}${billing.timeline ? ` · ${billing.timeline}` : ''}</div></div>
        <div class="card"><div class="label">نوع الخطة</div><div class="value">${escapeHtml(plan.type ?? '—')}</div></div>
        <div class="card"><div class="label">بداية الدورة</div><div class="value">${billing.cycleStart ? formatDateDb(billing.cycleStart) : 'غير متاح'}</div><div class="sub" style="font-size:11px">${billing.cycleStart ? 'تاريخ البدء' : 'Turso API لا توضح تواريخ الدورة مباشرة · ' + escapeHtml(billing.timeline || '—')}</div></div>
        <div class="card"><div class="label">نهاية الدورة</div><div class="value">${billing.cycleEnd ? formatDateDb(billing.cycleEnd) : 'غير متاح'}</div><div class="sub" style="font-size:11px">${billing.cycleEnd ? 'تاريخ الانتهاء' : 'يتم التعيين تلقائياً في بداية كل فترة'}</div></div>
        <div class="card"><div class="label">الأيام المتبقية</div><div class="value">${billing.daysRemaining != null ? billing.daysRemaining : '—'}</div></div>
        <div class="card"><div class="label">آخر تحديث</div><div class="value">${usageAgo(usage.fetchedAt)}</div></div>
      </div>
      ${!billing.cycleStart && !billing.cycleEnd ? `<div class="empty" style="font-size:12px;color:var(--text-mute);margin-top:8px">⚠️ تواريخ دورة الفوترة غير متوفرة من Turso Platform API مباشرة — يتم عرض نوع الاشتراك (${escapeHtml(billing.timeline || '—')}) بدلاً من تواريخ افتراضية.</div>` : ''}
    </div>`;

  // الاتجاهات
  const snaps = (trends && trends.snapshots) || [];
  const labels = snaps.map(x => new Date(x.captured_at).toLocaleDateString('ar-SA', { month: 'short', day: 'numeric' }));
  const storageValues = snaps.map(x => x.storage_bytes ?? 0);
  const rowsReadValues = snaps.map(x => x.rows_read ?? 0);
  const rowsWrittenValues = snaps.map(x => x.rows_written ?? 0);

  let trendsHtml = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">📈 اتجاهات الاستهلاك (آخر 7 أيام)</div>
        <div style="display:flex;gap:8px">
          <button class="period-btn db-period-btn active" data-period="7d" onclick="setDbPeriod('7d')">آخر 7 أيام</button>
          <button class="period-btn db-period-btn" data-period="24h" onclick="setDbPeriod('24h')">آخر 24 ساعة</button>
          <button class="period-btn db-period-btn" data-period="30d" onclick="setDbPeriod('30d')">آخر 30 يوماً</button>
        </div>
      </div>
        <div class="intel-chart-container" style="height:260px">
          <canvas id="db-trends-chart" width="700" height="200"></canvas>
        </div>
        <div class="intel-chart-legend" style="justify-content:center">
          <span class="intel-legend-item"><span class="intel-legend-dot" style="background:#c3c3c3"></span>التخزين</span>
          <span class="intel-legend-item"><span class="intel-legend-dot" style="background:#8e8e8e"></span>Rows Read</span>
          <span class="intel-legend-item"><span class="intel-legend-dot" style="background:#22c55e"></span>Rows Written</span>
        </div>
        ${snaps.length === 0 ? '<div class="empty">لا توجد بيانات اتجاهات بعد. يتم التقاط لقطات دورية ابتداءً من تفعيل النظام.</div>' : ''}
      </div>`;

  // حالة القاعدة
  const healthStatus = health.connected ? 'متصل' : 'غير متاح';
  const healthCls = health.connected ? 'success' : 'muted';
  let healthHtml = `
    <div class="panel">
      <div class="panel-header"><div class="panel-title">🏥 صحة قاعدة البيانات</div></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        <div class="card"><div class="label">حالة الاتصال</div><div class="value">${healthStatus}</div><div class="sub">${health.responseTimeMs != null ? `استجابة ${health.responseTimeMs}ms` : '—'}</div></div>
        <div class="card"><div class="label">آخر طلب ناجح</div><div class="value">${health.lastSuccessfulRequest ? usageAgo(health.lastSuccessfulRequest) : 'غير متاح'}</div></div>
        <div class="card"><div class="label">المصدر</div><div class="value">${available ? 'Turso Platform API' : 'غير متاح'}</div><div class="sub">الاستخدام الرسمي</div></div>
        <div class="card"><div class="label">البيانات الوهمية</div><div class="value" style="color:var(--danger)">لا</div><div class="sub">جميع القيم رسمية</div></div>
      </div>
    </div>`;

  contentArea.innerHTML = `
    <div class="content-area">
      <div class="db-analytics-header">
        <h2>قاعدة بيانات Blade X — التحليلات</h2>
        <p class="subtitle">مراجعة شاملة لاستهلاك Turso والصحة والاتجاهات</p>
      </div>
      ${overviewHtml}
      ${trendsHtml}
      ${healthHtml}
    </div>`;

  try {
    drawLineChart('db-trends-chart', labels, [
      { label: 'التخزين', values: storageValues, color: '#c3c3c3' },
      { label: 'Rows Read', values: rowsReadValues, color: '#8e8e8e' },
      { label: 'Rows Written', values: rowsWrittenValues, color: '#22c55e' },
    ]);
  } catch { /* الرسم 선택ي */ }
}

let dbPeriod = '7d';
async function setDbPeriod(p) {
  dbPeriod = p;
  try {
    const trends = await api(`/api/db/usage/trends?period=${p}`);
    const snaps = (trends && trends.snapshots) || [];
    const labels = snaps.map(x => new Date(x.captured_at).toLocaleDateString('ar-SA', { month: 'short', day: 'numeric' }));
    const storageValues = snaps.map(x => x.storage_bytes ?? 0);
    const rowsReadValues = snaps.map(x => x.rows_read ?? 0);
    const rowsWrittenValues = snaps.map(x => x.rows_written ?? 0);
    drawLineChart('db-trends-chart', labels, [
      { label: 'التخزين', values: storageValues, color: '#c3c3c3' },
      { label: 'Rows Read', values: rowsReadValues, color: '#8e8e8e' },
      { label: 'Rows Written', values: rowsWrittenValues, color: '#22c55e' },
    ]);
    document.querySelectorAll('.db-period-btn').forEach(b => b.classList.toggle('active', b.dataset.period === p));
  } catch { /* ignore */ }
}
// ============================================================
// Router
// ============================================================
const pages = {
  overview: { title: 'Overview', subtitle: 'نظرة عامة', fn: pageOverview },
  welcome: { title: 'Welcome System', subtitle: 'إعدادات الترحيب', fn: pageWelcome },
  'image-editor': { title: 'Welcome Image Editor', subtitle: 'تخصيص صورة الترحيب', fn: pageImageEditor },
  buttons: { title: 'Welcome Buttons', subtitle: 'أزرار الترحيب', fn: pageButtons },
  logs: { title: 'Log Channels', subtitle: 'قنوات السجلات', fn: pageLogs },
  activity: { title: 'Activity Log', subtitle: 'سجل الأحداث', fn: pageActivity },
  moderation: { title: 'Moderation', subtitle: 'سجل العقوبات', fn: pageModeration },
  antispam: { title: 'Anti-Spam', subtitle: 'مكافحة السبام', fn: pageAntiSpam },
  antiraid: { title: 'Anti-Raid', subtitle: 'مكافحة موجات الدخول', fn: pageAntiRaid },
  antinuke: { title: 'Anti-Nuke', subtitle: 'حماية من التخريب', fn: pageAntiNuke },
  spamtrap: { title: 'Spam Trap', subtitle: 'مصيدة الحسابات المخترقة', fn: pageSpamTrap },
  selfroles: { title: 'Self Roles', subtitle: 'لوحة الرولات', fn: pageSelfRoles },
  movie: { title: 'Movie Night Review', subtitle: 'تقييم فعالية السينما', fn: pageMovie },
  'movie-manager': { title: 'Movie Night Manager', subtitle: 'اقتراحات · فئات · تصويت سري · عجلة حظ · اختبارات', fn: pageMovieManager },
  media: { title: 'Media Show', subtitle: 'عرض الصور والفيديوهات', fn: pageMediaShow },
  support: { title: 'Support Center', subtitle: 'التذاكر والاقتراحات', fn: pageSupport },
  texts: { title: 'Text Customizer', subtitle: 'تخصيص النصوص والألوان', fn: pageTexts },
  emojis: { title: 'Emoji Manager', subtitle: 'إدارة الإيموجيات', fn: pageEmojis },
  builder: { title: 'Message Builder', subtitle: 'إنشاء رسائل Discord', fn: pageBuilder },
    'movie-customizer': { title: 'Movie Night Customizer', subtitle: 'تخصيص رسائل وإيموجيات السينما', fn: pageMovieCustomizer },
  robrun: { title: 'Robrun Manager', subtitle: 'إدارة سيرفر Robrun بمدة قابلة للتخصيص', fn: pageRobrun },
  'robrun-customize': { title: 'Robrun Customization', subtitle: 'تخصيص نصوص وإيموجيات وصورة اللوحة', fn: pageRobrunCustomize },
  'robrun-participants': { title: 'Robrun Participants', subtitle: 'إدارة المشاركين', fn: pageRobrunParticipants },
  'robrun-history': { title: 'Robrun History', subtitle: 'سجل الجلسات السابقة', fn: pageRobrunHistory },
  'robrun-features': { title: 'Robrun Features', subtitle: 'القنوات، Auto Join، Info، Help، Settlement، Clan', fn: pageRobrunFeatures },
  'robrun-announcements': { title: 'Robrun Announcements', subtitle: 'إدارة إعلانات ROB RUN وConflict', fn: pageRobrunAnnouncements },
  'robrun-wipe': { title: 'Robrun Wipe Manager', subtitle: 'تنظيف القنوات الدوري والآمن', fn: pageRobrunWipe },
  intelligence: { title: 'Server Intelligence', subtitle: 'مركز الذكاء والتحليلات للسيرفر', fn: pageIntelligence },
  dbusage: { title: 'Database Usage Monitor', subtitle: 'مراقبة استهلاك قاعدة بيانات Turso', fn: pageDbUsage },
  settings: { title: 'Settings', subtitle: 'معلومات النظام', fn: pageSettings },
};

async function navigate(section) {
  if (typeof mnmDirty !== 'undefined' && mnmDirty && section !== 'movie-manager') {
    if (!confirm('لديك تغييرات غير محفوظة في Movie Night Manager. مغادرة الصفحة دون حفظ؟')) return;
    mnmDirty = false;
  }
  currentSection = section;
  if (section !== 'dbusage') stopDbAutoRefresh();
  const page = pages[section] || pages.overview;
  pageTitle.textContent = page.title;
  pageSubtitle.textContent = page.subtitle;
  contentArea.innerHTML = '<div class="loader">جارٍ التحميل...</div>';
  document.querySelectorAll('#main-nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.section === section);
  });
  history.replaceState({}, '', `#${section}`);

  let done = false;
  const watchdog = setTimeout(() => {
    if (done) return;
    done = true;
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">⏱️ انتهت مهلة التحميل</div></div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('${section}')">🔄 إعادة المحاولة</button></div>
      </div>`;
  }, 20000);

  try {
    await page.fn();
    done = true;
    clearTimeout(watchdog);
  } catch (e) {
    done = true;
    clearTimeout(watchdog);
    console.error(`[Blade X] navigate('${section}') failed:`, e);
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ خطأ في تحميل القسم</div></div>
        <div class="panel-desc">${escapeHtml(e?.message || 'خطأ غير معروف')}</div>
        <div class="btn-row"><button class="btn-primary" onclick="navigate('${section}')">🔄 إعادة المحاولة</button></div>
      </div>`;
  }
}

document.querySelectorAll('#main-nav a').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(link.dataset.section);
    document.body.classList.remove('sidebar-open');
  });
});

const mobileMenuBtn = $('mobile-menu-btn');
const sidebarOverlay = $('sidebar-overlay');
if (mobileMenuBtn) {
  mobileMenuBtn.addEventListener('click', () => {
    document.body.classList.toggle('sidebar-open');
  });
}
if (sidebarOverlay) {
  sidebarOverlay.addEventListener('click', () => {
    document.body.classList.remove('sidebar-open');
  });
}

$('logout-btn').addEventListener('click', async () => {
  await fetch('/auth/logout', { method: 'POST', credentials: 'include' });
  window.location.href = '/auth/login';
});

// ============================================================
// V2 Mention Autocomplete (Member Search)
// ============================================================
let mentionDebounce = null;
let currentMentionQuery = null;

function mbHandleMentionInput(textarea) {
  const textBeforeCursor = textarea.value.slice(0, textarea.selectionStart);
  const match = textBeforeCursor.match(/@([^\s@]*)$/);
  const dropdown = $('mb-mention-dropdown');
  
  if (!match) {
    dropdown.classList.add('hidden');
    currentMentionQuery = null;
    return;
  }

  const query = match[1];
  if (query.length === 0) {
     dropdown.classList.add('hidden');
     return;
  }

  currentMentionQuery = query;
  clearTimeout(mentionDebounce);
  mentionDebounce = setTimeout(async () => {
    try {
      const [members, roles] = await Promise.all([
        api(`/api/discord/members?q=${encodeURIComponent(query)}`),
        api('/api/discord/roles')
      ]);
      
      if (currentMentionQuery !== query) return;

      let html = '';

      // 1. خيارات @everyone و @here
      if ('everyone'.includes(query.toLowerCase())) {
        html += `<div class="mention-item" onclick="mbInsertMention('', '', 'everyone')" style="border-bottom:1px solid #1e1f22;">
                  <div style="font-weight:bold;color:#fff;font-size:13px;padding:4px 0;">@everyone</div>
                 </div>`;
      }
      if ('here'.includes(query.toLowerCase())) {
        html += `<div class="mention-item" onclick="mbInsertMention('', '', 'here')" style="border-bottom:1px solid #1e1f22;">
                  <div style="font-weight:bold;color:#fff;font-size:13px;padding:4px 0;">@here</div>
                 </div>`;
      }

      // 2. الرولات
      const matchingRoles = roles.filter(r => r.name.toLowerCase().includes(query.toLowerCase())).slice(0, 10);
      for (const r of matchingRoles) {
        const colorHex = r.color ? '#' + r.color.toString(16).padStart(6, '0') : '#99aab5';
        html += `
          <div class="mention-item" onclick="mbInsertMention('${r.id}', '${escapeHtml(r.name)}', 'role')">
            <div style="width:14px;height:14px;border-radius:50%;background:${colorHex};margin-right:8px;"></div>
            <div style="font-weight:bold;color:#fff;font-size:13px;">@${escapeHtml(r.name)}</div>
          </div>`;
      }

      // 3. الأعضاء
      for (const m of members) {
        html += `
          <div class="mention-item" onclick="mbInsertMention('${m.id}', '${escapeHtml(m.displayName)}', 'user')">
            <img src="${m.avatar}" class="mention-avatar" onerror="this.src='/assets/logo.png'">
            <div>
              <div style="font-weight:bold;color:#fff;font-size:13px;">${escapeHtml(m.displayName)}</div>
              <div style="font-size:11px;color:#b5bac1;">@${escapeHtml(m.username)}</div>
            </div>
          </div>`;
      }

      if (!html) {
        dropdown.classList.add('hidden');
        return;
      }

      dropdown.innerHTML = html;
      dropdown.classList.remove('hidden');
    } catch (e) {
      console.error(e);
    }
  }, 300);
}

function mbInsertMention(id, name, type) {
  const textarea = $('mb-v2-content-input');
  const textBeforeCursor = textarea.value.slice(0, textarea.selectionStart);
  const textAfterCursor = textarea.value.slice(textarea.selectionStart);
  
  const match = textBeforeCursor.match(/@([^\s@]*)$/);
  if (!match) return;

  let replacement = '';
  if (type === 'user') replacement = `<@${id}>`;
  else if (type === 'role') replacement = `<@&${id}>`;
  else if (type === 'everyone') replacement = '@everyone';
  else if (type === 'here') replacement = '@here';

  const textToReplace = match[0];
  const newTextBefore = textBeforeCursor.slice(0, -textToReplace.length) + replacement + ' ';
  
  textarea.value = newTextBefore + textAfterCursor;
  builderState.v2Content = textarea.value;
  
  textarea.selectionStart = textarea.selectionEnd = newTextBefore.length;
  textarea.focus();
  
  $('mb-mention-dropdown').classList.add('hidden');
  currentMentionQuery = null;
  renderBuilderPreview();
}

// إخفاء القائمة عند النقر خارجها
document.addEventListener('click', (e) => {
  const dropdown = $('mb-mention-dropdown');
  const textarea = $('mb-v2-content-input');
  if (dropdown && textarea && !dropdown.contains(e.target) && e.target !== textarea) {
    dropdown.classList.add('hidden');
  }
});

// ============================================================
// Init
// ============================================================
async function init() {
  console.log('[Blade X] init() starting');
  try {
    await loadMe();
    await loadDiscordData();
    await refreshStatus();
    setInterval(refreshStatus, 30_000);
    const hash = window.location.hash.replace('#', '');
    navigate(pages[hash] ? hash : 'overview');
  } catch (e) {
    console.error('[Blade X] init() failed:', e);
    contentArea.innerHTML = `
      <div class="panel">
        <div class="panel-header"><div class="panel-title">❌ خطأ في تحميل Dashboard</div></div>
        <div class="panel-desc">${escapeHtml(e?.message || 'خطأ')}</div>
        <div class="btn-row"><button class="btn-primary" onclick="location.reload()">🔄 إعادة المحاولة</button></div>
      </div>`;
  }
}

// ============================================================
// Movie Night Customizer
// ============================================================
async function pageMovieCustomizer() {
  contentArea.innerHTML = '<div class="loader">جارٍ تحميل التخصيصات...</div>';
  try {
    const data = await api('/api/texts/registry');
    const movieTexts = data.texts.filter(t => t.category === 'movie_night');

    // Mutually exclusive groups: each key is rendered exactly once.
    let pool = [...movieTexts];
    const take = (fn) => {
      const selected = pool.filter(fn);
      const keys = new Set(selected.map(t => t.key));
      pool = pool.filter(t => !keys.has(t.key));
      return selected;
    };
    const groups = {
      'بدء الجلسة والدعوة (DM)': take(t => t.key.includes('dm.')),
      'رسائل الشكر والتقييم': take(t => t.key.includes('thanks') || t.key.includes('review')),
      'الملخص والثريد': take(t => t.key.includes('thread') || t.key.includes('summary')),
      'لوحة المسودة': take(t => t.key.includes('draft')),
      'النوافذ المنبثقة (Modal)': take(t => t.key.includes('modal')),
      'اقتراحات الأفلام': take(t => t.key.includes('suggest.')),
      'الفئات': take(t => t.key.includes('category.')),
      'التصويت السري': take(t => t.key.includes('poll.')),
      'عجلة الحظ': take(t => t.key.includes('roulette.')),
      'رسائل النجاح': take(t => t.key.includes('success')),
      'رسائل الأخطاء': take(t => t.key.includes('error')),
    };

    let html = `
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">🎬 Movie Night Customizer</div>
          <div class="btn-row" style="margin:0">
            <button class="btn-secondary" onclick="pageMovieCustomizer()">🔄 تحديث</button>
          </div>
        </div>
        <div class="panel-desc">قم بتخصيص جميع النصوص والرسائل والإيموجيات الخاصة بنظام Movie Night. يمكنك استخدام المتغيرات مثل <code>{movie}</code> و <code>{user}</code> و <code>{stars}</code>.</div>
    `;

    for (const [groupName, texts] of Object.entries(groups)) {
      if (texts.length === 0) continue;
      html += `
        <div class="panel" style="background:var(--bg-elev-2); margin-top:20px">
          <div class="panel-header"><div class="panel-title" style="font-size:15px">${groupName}</div></div>
          <table class="table">
            <thead><tr><th>الوصف</th><th>القيمة (يدعم المتغيرات)</th><th>المتغيرات</th><th>الحالة</th><th></th></tr></thead>
            <tbody>
              ${texts.map(t => `
                <tr>
                  <td style="font-size:12px">${escapeHtml(t.description)}<br><code style="font-size:10px;color:#8e8e8e">${t.key}</code></td>
                  <td style="min-width:300px">
                    <textarea data-movie-text-key="${t.key}" rows="2" style="width:100%; font-family:monospace;">${escapeHtml(t.currentValue)}</textarea>
                  </td>
                  <td style="font-size:11px">${t.variables.length > 0 ? t.variables.map(v => `<code>{${v}}</code>`).join(' ') : '—'}</td>
                  <td>${t.isCustomized ? '<span class="badge success">مُخصَّص</span>' : '<span class="badge muted">افتراضي</span>'}</td>
                  <td style="white-space:nowrap">
                    <button class="btn-success" style="padding:5px 10px;font-size:12px" onclick="saveMovieText('${t.key}')">💾</button>
                    <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="resetMovieText('${t.key}')">↺</button>
                    <button class="btn-secondary" style="padding:5px 10px;font-size:12px" onclick="previewMovieText('${t.key}')">👁️</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }
    html += `</div>`;
    
    html += `
      <div id="movie-preview-modal" class="modal-overlay hidden">
        <div class="modal" style="max-width:600px">
          <h3 id="movie-preview-title">معاينة الرسالة</h3>
          <div id="movie-preview-body" style="background:#1e1f22; padding:16px; border-radius:8px; margin-bottom:16px; border-left:4px solid #e91e63; color:#dbdee1; font-family:Tajawal, sans-serif;"></div>
          <div class="modal-actions">
            <button class="btn-secondary" onclick="document.getElementById('movie-preview-modal').classList.add('hidden')">إغلاق</button>
          </div>
        </div>
      </div>
    `;

    contentArea.innerHTML = html;
  } catch (e) {
    contentArea.innerHTML = `<div class="panel"><div class="panel-desc" style="color:red">❌ فشل التحميل: ${escapeHtml(e.message)}</div></div>`;
  }
}

async function saveMovieText(key) {
  const input = document.querySelector(`[data-movie-text-key="${key}"]`);
  if (!input) return;
  try {
    await api('/api/texts/registry/save', { method: 'POST', body: JSON.stringify({ key, value: input.value }) });
    toast('✅ تم الحفظ', 'success'); pageMovieCustomizer();
  } catch (e) { toast(e.message, 'error'); }
}

async function resetMovieText(key) {
  if (!(await confirmModal('تأكيد', 'إعادة النص إلى الافتراضي؟'))) return;
  try {
    await api('/api/texts/registry/reset', { method: 'POST', body: JSON.stringify({ key }) });
    toast('✅ تمت الاستعادة', 'success'); pageMovieCustomizer();
  } catch (e) { toast(e.message, 'error'); }
}

function previewMovieText(key) {
  const input = document.querySelector(`[data-movie-text-key="${key}"]`);
  if (!input) return;
  let text = input.value;
  const vars = {
    movie: 'Inception', user: '<@1234567890>', rating: '5', average: '4.5', stars: '⭐⭐⭐⭐⭐', count: '10', reason: 'Error', sent: '5', failed: '0', total: '5', botName: 'Blade X', comment: 'فيلم رائع!',
    category: 'Adventure', number: '1', emoji: '🎬', year: ' (2014)', votes: '4', percent: '40', bar: '████░░░░░░', winner: '🏆', method: 'بالأغلبية', status: 'approved', id: '1', max: '3', field: 'movie_name', relative: '<t:1797446779:R>', full: '<t:1797446779:f>', time: '<t:1797446779:f>', url: 'https://example.com',
  };
  text = text.replace(/\{(\w+)\}/g, (match, v) => vars[v] || match);
  text = escapeHtml(text).replace(/\*\*(.*?)\*\*/g, '<b>$1</b>').replace(/\*(.*?)\*/g, '<i>$1</i>').replace(/\n/g, '<br>');
  document.getElementById('movie-preview-title').textContent = `معاينة: ${key}`;
  document.getElementById('movie-preview-body').innerHTML = text;
  document.getElementById('movie-preview-modal').classList.remove('hidden');
}

// ============================================================
// Movie Night Manager (suggestions · categories · secret poll · roulette)
// ============================================================
let mnmData = null;
let mnmDirty = false;
let mnmSaving = false;
let mnmActiveTab = 'suggestions';

async function pageMovieManager() {
  mnmData = await api('/api/movie-night/manager');
  mnmDirty = false;
  mnmRender();
}

window.addEventListener('beforeunload', (e) => {
  if (mnmDirty) { e.preventDefault(); e.returnValue = ''; }
});

function mnmEsc(v) { return escapeHtml(v); }

function mnmPath(obj, path) {
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function mnmSetPath(obj, path, value) {
  const parts = String(path).split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (cur[k] == null) cur[k] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]] = value;
}

function mnmTextRow(key, hintOverride) {
  const t = (mnmData.texts || []).find((x) => x.key === key);
  if (!t) return `<div class="form-row"><label>${mnmEsc(key)}</label><span class="badge danger">غير مسجل في Text Registry</span></div>`;
  const val = t.currentValue ?? '';
  const long = val.includes('\n') || val.length > 90;
  const control = long
    ? `<textarea rows="2" data-mnm-text="${mnmEsc(key)}">${mnmEsc(val)}</textarea>`
    : `<input type="text" data-mnm-text="${mnmEsc(key)}" value="${mnmEsc(val)}" ${t.maxLength ? `maxlength="${t.maxLength}"` : ''}>`;
  return `<div class="form-row">
    <label>${mnmEsc(hintOverride || t.description || key)}<br><code class="mnm-key">${mnmEsc(key)}</code>${t.variables && t.variables.length ? `<br><span class="mnm-vars">${t.variables.map((v) => `{${mnmEsc(v)}}`).join(' ')}</span>` : ''}</label>
    ${control}
    <span class="badge ${t.isCustomized ? 'success' : 'muted'}">${t.isCustomized ? 'مخصص' : 'افتراضي'}</span>
  </div>`;
}

function mnmEmojiRow(key, hintOverride) {
  const e = (mnmData.emojis || []).find((x) => x.key === key);
  const val = e?.value ?? '';
  return `<div class="form-row">
    <label>${mnmEsc(hintOverride || e?.description || key)}<br><code class="mnm-key">${mnmEsc(key)}</code></label>
    <input type="text" data-mnm-emoji="${mnmEsc(key)}" value="${mnmEsc(val)}">
    <span class="badge muted">${mnmEsc(val)}</span>
  </div>`;
}

function mnmColorRow(key, hintOverride) {
  const c = (mnmData.colors || []).find((x) => x.key === key);
  const val = c?.currentValue ?? '#8e8e8e';
  return `<div class="form-row">
    <label>${mnmEsc(hintOverride || c?.description || key)}<br><code class="mnm-key">${mnmEsc(key)}</code></label>
    <input type="color" value="${mnmEsc(val)}" oninput="this.nextElementSibling.value=this.value; mnmSetDirty(true)">
    <input type="text" data-mnm-color="${mnmEsc(key)}" value="${mnmEsc(val)}" pattern="^#[0-9a-fA-F]{6}$">
  </div>`;
}

function mnmCheckbox(path, checked, label) {
  return `<label class="switch"><input type="checkbox" data-mnm-path="${path}" ${checked ? 'checked' : ''}><span class="track"></span><span class="label-text">${mnmEsc(label || '')}</span></label>`;
}
function mnmNumberInput(path, value, min, max, step = 1) {
  return `<input type="number" data-mnm-path="${path}" data-mnm-type="number" value="${Number(value)}" min="${min}" max="${max}" step="${step}">`;
}
function mnmSelectInput(path, value, options) {
  return `<select data-mnm-path="${path}">${options.map((o) => `<option value="${mnmEsc(o)}" ${String(o) === String(value) ? 'selected' : ''}>${mnmEsc(o)}</option>`).join('')}</select>`;
}
function mnmChannelSelect(path, value, types) {
  const list = types ? discordChannels.filter((c) => types.includes(c.type)) : discordChannels;
  return `<select data-mnm-path="${path}" data-mnm-type="nullable"><option value="">— بدون —</option>${list.map((c) => `<option value="${c.id}" ${c.id === value ? 'selected' : ''}>#${mnmEsc(c.name)}</option>`).join('')}</select>`;
}
function mnmRoleSelect(path, value) {
  return `<select data-mnm-path="${path}" data-mnm-type="nullable"><option value="">— بدون —</option>${discordRoles.map((r) => `<option value="${r.id}" ${r.id === value ? 'selected' : ''}>@${mnmEsc(r.name)}</option>`).join('')}</select>`;
}
function mnmRow(label, control, hint) {
  return `<div class="form-row"><label>${label}${hint ? `<br><span class="mnm-vars">${hint}</span>` : ''}</label>${control}</div>`;
}
function mnmPanel(title, body, desc) {
  return `<div class="panel"><div class="panel-header"><div class="panel-title">${title}</div></div>${desc ? `<div class="panel-desc">${desc}</div>` : ''}${body}</div>`;
}
function mnmDetails(summary, body, open = false) {
  return `<details class="mnm-details" ${open ? 'open' : ''}><summary>${summary}</summary><div class="mnm-details-body">${body}</div></details>`;
}

function mnmCategoryName(id) {
  return (mnmData.categories || []).find((c) => c.id === id)?.name ?? '—';
}
function mnmEmojiValue(key) {
  return (mnmData.emojis || []).find((e) => e.key === key)?.value ?? '';
}

function mnmRender() {
  if (!mnmData) return;
  const state = mnmData.categoryState || {};
  const current = mnmCategoryName(state.current_category_id);
  const next = mnmCategoryName(state.next_category_id);
  const active = mnmData.activeSession;
  const tabs = [
    ['suggestions', '🎬 الاقتراحات'],
    ['categories', '🧭 الفئات'],
    ['poll', '🗳️ التصويت'],
    ['roulette', '🎡 عجلة الحظ'],
    ['history', '📜 السجل'],
    ['playground', '🧪 Playground'],
  ];
  const panels = [
    ['suggestions', mnmTabSuggestions()],
    ['categories', mnmTabCategories()],
    ['poll', mnmTabPoll()],
    ['roulette', mnmTabRoulette()],
    ['history', mnmTabHistory()],
    ['playground', mnmTabPlayground()],
  ];
  contentArea.innerHTML = `
    <div class="panel mnm-toolbar">
      <div class="mnm-toolbar-main">
        <div>
          <div class="panel-desc" style="margin:6px 0 0">
            الفئة الحالية: <strong>${mnmEsc(current)}</strong> · الفئة القادمة: <strong>${mnmEsc(next)}</strong>
            ${active ? ` · جلسة نشطة: <strong>${mnmEsc(active.movie_name)}</strong>` : ''}
          </div>
        </div>
        <div id="mnm-dirty" class="mnm-dirty ${mnmDirty ? 'dirty' : ''}">${mnmDirty ? '● تغييرات غير محفوظة' : '✓ محفوظ'}</div>
      </div>
      <div class="btn-row" style="margin:12px 0 0">
        <button class="btn-primary" id="mnm-save-btn" onclick="mnmSave(this)">💾 Save Changes</button>
        <button class="btn-secondary" onclick="mnmRestore()">↺ Restore Saved Settings</button>
        <button class="btn-secondary" onclick="mnmReload()">🔄 Reload</button>
      </div>
    </div>
    <div class="mnm-tabs">
      ${tabs.map(([id, label]) => `<button class="mnm-tab ${mnmActiveTab === id ? 'active' : ''}" data-tab="${id}" onclick="mnmSwitchTab('${id}')">${label}</button>`).join('')}
    </div>
    <div id="mnm-tab-content">
      ${panels.map(([id, html]) => `<div class="mnm-tab-panel ${mnmActiveTab === id ? '' : 'hidden'}" data-tab="${id}">${html}</div>`).join('')}
    </div>
    <div id="mnm-playground-output"></div>
  `;
  mnmAttachListeners();
  mnmInitPollBuilder();
  mnmStartPollsPolling();
}

function mnmAttachListeners() {
  document.querySelectorAll('#mnm-tab-content [data-mnm-path], #mnm-tab-content [data-mnm-text], #mnm-tab-content [data-mnm-emoji], #mnm-tab-content [data-mnm-color], #mnm-tab-content [data-mnm-cat-name], #mnm-tab-content [data-mnm-cat-enabled], #mnm-tab-content [data-mnm-cat-color], #mnm-tab-content [data-mnm-banner]').forEach((el) => {
    el.addEventListener('input', () => mnmSetDirty(true));
    el.addEventListener('change', () => mnmSetDirty(true));
  });
}

function mnmSetDirty(v) {
  mnmDirty = v;
  const el = $('mnm-dirty');
  if (el) {
    el.textContent = v ? '● تغييرات غير محفوظة' : '✓ محفوظ';
    el.classList.toggle('dirty', v);
  }
}

function mnmSwitchTab(tab) {
  mnmActiveTab = tab;
  document.querySelectorAll('.mnm-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.mnm-tab-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.tab !== tab));
}

// ===== Collection =====
function mnmCollectConfig() {
  const cfg = JSON.parse(JSON.stringify(mnmData.config));
  document.querySelectorAll('[data-mnm-path]').forEach((el) => {
    const path = el.dataset.mnmPath;
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.dataset.mnmType === 'number') v = Number(el.value);
    else if (el.dataset.mnmType === 'duration-minutes') v = Math.max(1, Number(el.value)) * 60000;
    else if (el.dataset.mnmType === 'duration-days') v = Math.max(0, Number(el.value)) * 86400000;
    else if (el.dataset.mnmType === 'nullable') v = el.value ? el.value : null;
    else v = el.value;
    mnmSetPath(cfg, path, v);
  });
  return cfg;
}
function mnmCollectTexts() {
  const out = {};
  document.querySelectorAll('[data-mnm-text]').forEach((el) => { out[el.dataset.mnmText] = el.value; });
  return out;
}
function mnmCollectEmojis() {
  const out = {};
  document.querySelectorAll('[data-mnm-emoji]').forEach((el) => {
    const key = el.dataset.mnmEmoji;
    if (!(key in out)) out[key] = el.value; // first field wins if a key is rendered twice
  });
  return out;
}
function mnmCollectColors() {
  const out = {};
  document.querySelectorAll('[data-mnm-color]').forEach((el) => { out[el.dataset.mnmColor] = el.value; });
  return out;
}
function mnmCollectCategories() {
  return [...document.querySelectorAll('#mnm-categories-list .mnm-category-row')].map((row) => {
    const id = Number(row.dataset.catId);
    return {
      id,
      name: row.querySelector('[data-mnm-cat-name]').value,
      emoji_key: row.querySelector('[data-mnm-emoji]').dataset.mnmEmoji,
      color: row.querySelector('[data-mnm-cat-color]')?.value ?? '#8e8e8e',
      banner_url: document.querySelector(`[data-mnm-banner="${id}"]`)?.value?.trim() || null,
      enabled: row.querySelector('[data-mnm-cat-enabled]').checked ? 1 : 0,
    };
  });
}

// ===== Save / restore / reload =====
async function mnmSave(btn) {
  if (mnmSaving) { toast('حفظ قيد التنفيذ بالفعل...', 'info'); return; }
  mnmSaving = true;
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Saving...'; }
  try {
    const payload = {
      config: mnmCollectConfig(),
      texts: mnmCollectTexts(),
      emojis: mnmCollectEmojis(),
      colors: mnmCollectColors(),
      categories: mnmCollectCategories(),
      currentId: Number($('mnm-current-category')?.value) || null,
      nextId: Number($('mnm-next-category')?.value) || null,
      autoRotate: $('mnm-auto-rotate')?.checked !== false,
    };
    await api('/api/movie-night/config', { method: 'POST', body: JSON.stringify(payload) });
    mnmSetDirty(false);
    toast('Settings Saved Successfully.', 'success');
    await pageMovieManager();
  } catch (e) {
    toast(e.message || 'فشل الحفظ', 'error');
  } finally {
    mnmSaving = false;
    if (btn && document.contains(btn)) { btn.disabled = false; btn.textContent = '💾 Save Changes'; }
  }
}

async function mnmRestore() {
  if (mnmDirty && !(await confirmModal('تأكيد', 'سيتم تجاهل التغييرات غير المحفوظة واستعادة المحفوظ من قاعدة البيانات. متابعة؟'))) return;
  await pageMovieManager();
  toast('تمت استعادة الإعدادات المحفوظة.', 'success');
}

async function mnmReload() {
  if (mnmDirty && !(await confirmModal('تأكيد', 'إعادة التحميل ستتجاهل التغييرات غير المحفوظة. متابعة؟'))) return;
  await pageMovieManager();
}

// ===== Suggestions tab =====
function mnmTabSuggestions() {
  const s = mnmData.config.suggestions;
  const list = mnmData.suggestions || [];
  const statusBadge = (st) => st === 'approved' ? 'success' : st === 'rejected' ? 'danger' : 'warn';
  return mnmPanel('⚙️ Forum Suggestion Settings', `
      ${mnmRow('Enable / Disable Suggestions', mnmCheckbox('suggestions.enabled', s.enabled, 'تفعيل نظام الاقتراحات'))}
      ${mnmRow('Test Channel (Playground)', mnmChannelSelect('suggestions.testChannelId', s.testChannelId, [0]), 'قناة نصية لاختبار الرسالة — لا يُرسل الاختبار إلى أقسام الـ Forum الحقيقية.')}
      ${mnmRow('Member Cooldown Per Section (days)', `<input type="number" min="0" max="90" step="0.5" data-mnm-path="suggestions.cooldownMs" data-mnm-type="duration-days" value="${Number((s.cooldownMs / 86400000).toFixed(2))}"> <span class="mnm-vars">0 = بدون Cooldown · الافتراضي 7 أيام · يظهر للعضو عداد تنازلي عند الانتظار</span>`)}
      ${mnmRow('Required Movie Name', '<span class="badge success">إجباري دائمًا</span>')}
      ${mnmRow('Why This Movie?', '<span class="badge success">إجباري دائمًا (متعدد الأسطر)</span>')}
      ${mnmRow('Allow Same Movie From Different Members', mnmCheckbox('suggestions.allowDuplicateAcrossMembers', s.allowDuplicateAcrossMembers, 'السماح'))}
      ${mnmRow('Suggestion Button Style', mnmSelectInput('suggestions.buttonStyle', s.buttonStyle, ['Primary', 'Secondary', 'Success', 'Danger']), 'Discord button styles فقط — لا يمكن تعيين HEX مخصص لزر Discord.')}
      ${mnmRow('Attendance Notice', mnmCheckbox('suggestions.attendanceNoticeEnabled', s.attendanceNoticeEnabled, 'عرض التنبيه داخل Modal'))}
      ${mnmRow('Suggestion Main Image URL', `<input type="text" id="mnm-sug-image" data-mnm-path="suggestions.imageUrl" data-mnm-type="nullable" value="${mnmEsc(s.imageUrl || '')}" placeholder="https://..."> <input type="file" accept="image/*" onchange="mnmUploadImage(this,'mnm-sug-image')">`)}
      ${mnmRow('Embed Color', `<input type="color" data-mnm-path="suggestions.embedColor" value="${mnmEsc(s.embedColor)}">`)}
    `, 'كل الرسائل والإيموجيات أدناه مرتبطة مباشرة بـ Text Customizer و Emoji Manager.')
    + mnmForumThreadsPanel()
    + mnmPanel('🔘 Suggestion Button & Modal', `
      ${mnmTextRow('movie_night.suggest.button')}
      ${mnmEmojiRow('movie_suggest')}
      ${mnmTextRow('movie_night.suggest.modal_title')}
      ${mnmTextRow('movie_night.suggest.modal_movie_label')}
      ${mnmTextRow('movie_night.suggest.modal_reason_label')}
      ${mnmTextRow('movie_night.suggest.modal_movie_placeholder')}
      ${mnmTextRow('movie_night.suggest.modal_reason_placeholder')}
      ${mnmTextRow('movie_night.suggest.attendance_notice')}
    `)
    + mnmPanel('✉️ Messages', `
      ${mnmTextRow('movie_night.suggest.success')}
      ${mnmTextRow('movie_night.suggest.saved_no_channel')}
      ${mnmDetails('Error messages', [
        'error_disabled', 'error_session', 'error_not_recipient', 'error_limit', 'error_duplicate',
        'error_duplicate_other', 'error_invalid', 'error_channel',
      ].map((k) => mnmTextRow(`movie_night.suggest.${k}`)).join(''))}
      ${mnmDetails('Suggestion Embed', [
        'forum.embed_title', 'forum.embed_member', 'forum.embed_category', 'forum.embed_movie',
        'forum.embed_reason', 'forum.embed_footer',
      ].map((k) => mnmTextRow(`movie_night.${k}`)).join(''))}
      ${mnmDetails('Forum Panel & Sections', [
        'forum.panel_title', 'forum.panel_button', 'forum.panel_footer', 'forum.section_name',
        'forum.section_title', 'forum.section_description',
      ].map((k) => mnmTextRow(`movie_night.${k}`)).join(''))}
      ${mnmDetails('Admin colors', mnmColorRow('color.movie_suggestion'))}
    `)
    + mnmPanel('🎨 Preview', `<div class="btn-row">
      <button class="btn-secondary" onclick="mnmPreviewSuggestion()">🖼️ Preview Suggestion DM</button>
      <button class="btn-secondary" onclick="mnmPreviewSuggestionEmbed()">📄 Preview Suggestion Embed</button>
      <button class="btn-secondary" onclick="mnmPreviewAttendance()">⚠️ Preview Attendance Notice</button>
    </div>`)
    + mnmPanel(`📥 Suggestions (${list.length})${list.length ? ` · ⏳ ${list.filter((x) => x.status === 'pending').length} · ✅ ${list.filter((x) => x.status === 'approved').length} · ❌ ${list.filter((x) => x.status === 'rejected').length}` : ''}`, list.length === 0 ? '<div class="empty">لا توجد اقتراحات بعد.</div>' : `
      <table class="table"><thead><tr><th>الفيلم</th><th>العضو</th><th>الفئة</th><th>الحالة</th><th>التاريخ</th><th>إجراءات</th></tr></thead><tbody>
      ${list.map((x) => `<tr>
        <td><strong>${mnmEsc(x.movie_name)}</strong>${x.reason ? `<br><span class="mnm-vars">${mnmEsc(String(x.reason).slice(0, 140))}</span>` : ''}</td>
        <td><code>${mnmEsc(x.user_id)}</code></td>
        <td>${mnmEsc(mnmCategoryName(x.category_id))}</td>
        <td><span class="badge ${statusBadge(x.status)}">${mnmEsc(x.status)}</span></td>
        <td>${formatDate(x.created_at)}</td>
        <td class="mnm-actions">
          <button class="btn-success" title="Approve" onclick="mnmSuggestionAction(${x.id},'approved')">✅</button>
          <button class="btn-danger" title="Reject" onclick="mnmSuggestionAction(${x.id},'rejected')">❌</button>
          <button class="btn-secondary" title="Pending" onclick="mnmSuggestionAction(${x.id},'pending')">⏳</button>
          <button class="btn-danger" title="Delete" onclick="mnmSuggestionAction(${x.id},'delete')">🗑️</button>
        </td>
      </tr>`).join('')}</tbody></table>`);
}

async function mnmSuggestionAction(id, action) {
  if (mnmDirty && !(await confirmModal('تأكيد', 'لديك تغييرات غير محفوظة وستُفقد عند تحديث الجدول. متابعة؟'))) return;
  if (action === 'delete' && !(await confirmModal('تأكيد', 'حذف هذا الاقتراح نهائيًا؟'))) return;
  try {
    if (action === 'delete') await api(`/api/movie-night/suggestions/${id}`, { method: 'DELETE' });
    else await api(`/api/movie-night/suggestions/${id}/status`, { method: 'POST', body: JSON.stringify({ status: action }) });
    toast('✅ تم التحديث', 'success');
    await pageMovieManager();
  } catch (e) { toast(e.message, 'error'); }
}

// ===== Forum threads =====
function mnmForumThreadsPanel() {
  const sections = mnmData.forumSections || [];
  const cats = [...(mnmData.categories || [])].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  const byCat = new Map(sections.map((s) => [s.category_id, s]));
  return mnmPanel('🧵 Forum Threads', `
    <div class="panel-desc">الصق Thread ID لكل فئة في الـ Forum، ثم اضغط زر الإرسال لإرسال صورة القسم (إن وُجدت) ثم لوحة الاقتراحات إلى ذلك الـ Thread.</div>
    <div class="mnm-thread-list">
      ${cats.map((c) => {
        const sec = byCat.get(c.id);
        return `<div class="mnm-thread-row">
          <div class="mnm-thread-name">${mnmEsc(mnmEmojiValue(c.emoji_key))} <strong>${mnmEsc(c.name)}</strong></div>
          <input type="text" id="mnm-thread-${c.id}" value="${mnmEsc(sec?.thread_id || '')}" placeholder="Thread ID" maxlength="20">
          <input type="text" id="mnm-banner-${c.id}" data-mnm-banner="${c.id}" value="${mnmEsc(c.banner_url || '')}" placeholder="Image URL (optional)">
          <input type="file" accept="image/*" onchange="mnmUploadImage(this,'mnm-banner-${c.id}')">
          <button class="btn-primary" onclick="mnmSendForumPanel(${c.id}, this)">📨 إرسال</button>
        </div>`;
      }).join('')}
    </div>
  `);
}

async function mnmSendForumPanel(categoryId, btn) {
  const threadId = ($(`mnm-thread-${categoryId}`)?.value ?? '').trim();
  const bannerUrl = ($(`mnm-banner-${categoryId}`)?.value ?? '').trim();
  if (!/^\d{17,20}$/.test(threadId)) { toast('Thread ID غير صالح', 'error'); return; }
  if (btn) btn.disabled = true;
  try {
    const res = await api(`/api/movie-night/forum/panel/${categoryId}`, {
      method: 'POST',
      body: JSON.stringify({ threadId, bannerUrl: bannerUrl || null }),
      timeoutMs: 60000,
    });
    mnmShowModal('Forum Panel', `<ul class="mnm-test-lines">${(res.lines || []).map((l) => `<li>${mnmEsc(l)}</li>`).join('')}</ul>${res.error ? `<div class="panel-desc" style="color:var(--danger);white-space:pre-wrap">${mnmEsc(res.error)}</div>` : ''}`);
  } catch (e) { toast(e.message, 'error'); }
  finally { if (btn && document.contains(btn)) btn.disabled = false; }
}

// ===== Categories tab =====
function mnmTabCategories() {
  const state = mnmData.categoryState || {};
  const cats = [...(mnmData.categories || [])].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
  return mnmPanel('🧭 Movie Categories', `
      <div id="mnm-categories-list">
        ${cats.map((c, i) => `
          <div class="mnm-category-row" data-cat-id="${c.id}">
            <span class="mnm-cat-index">${i + 1}</span>
            <input type="text" data-mnm-cat-name value="${mnmEsc(c.name)}" maxlength="50" placeholder="Category name">
            <input type="text" data-mnm-emoji="${mnmEsc(c.emoji_key)}" value="${mnmEsc(mnmEmojiValue(c.emoji_key))}" placeholder="emoji">
            <span class="mnm-emoji-preview">${mnmEsc(mnmEmojiValue(c.emoji_key))}</span>
            <input type="color" data-mnm-cat-color value="${mnmEsc(c.color || '#8e8e8e')}" title="Category color">
            <label class="switch"><input type="checkbox" data-mnm-cat-enabled ${c.enabled ? 'checked' : ''}><span class="track"></span></label>
            <button class="btn-secondary" onclick="mnmMoveCategory(${c.id},-1)">↑</button>
            <button class="btn-secondary" onclick="mnmMoveCategory(${c.id},1)">↓</button>
          </div>`).join('')}
      </div>
      <div class="form-grid" style="margin-top:14px">
        ${mnmRow('Current Category', `<select id="mnm-current-category" onchange="mnmSetDirty(true)">${cats.map((c) => `<option value="${c.id}" ${c.id === state.current_category_id ? 'selected' : ''}>${mnmEsc(c.name)}</option>`).join('')}</select>`)}
        ${mnmRow('Next Category', `<select id="mnm-next-category" onchange="mnmSetDirty(true)">${cats.map((c) => `<option value="${c.id}" ${c.id === state.next_category_id ? 'selected' : ''}>${mnmEsc(c.name)}</option>`).join('')}</select>`)}
        ${mnmRow('Auto Rotation', `<label class="switch"><input type="checkbox" id="mnm-auto-rotate" ${state.auto_rotate ? 'checked' : ''} onchange="mnmSetDirty(true)"><span class="track"></span><span class="label-text">${state.auto_rotate ? 'مفعّل' : 'معطّل'}</span></label>`)}
      </div>
      <div class="btn-row">
        <button class="btn-secondary" onclick="mnmPreviewButtonText()">👁️ Preview Suggestion Button</button>
        <button class="btn-secondary" onclick="mnmRunPlayground('test-category-rotation')">🧭 Test Rotation</button>
      </div>
      <div id="mnm-cat-button-preview" class="mnm-preview-box"></div>
    `, 'الترتيب دوري: Horror → Action → Comedy → Science Fiction → Adventure ثم يعود إلى Horror. الفئة القادمة هي فئة اقتراحات السهرة القادمة.')
    + mnmPanel('😀 Category Emojis', ['category_horror', 'category_action', 'category_comedy', 'category_scifi', 'category_adventure'].map((k) => mnmEmojiRow(k)).join(''), 'تُدار عبر Emoji Manager نفسه — لا مصدر إيموجي ثانٍ.');
}

function mnmMoveCategory(id, dir) {
  const row = document.querySelector(`.mnm-category-row[data-cat-id="${id}"]`);
  if (!row) return;
  const list = row.parentElement;
  const sibling = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
  if (!sibling) return;
  if (dir < 0) list.insertBefore(row, sibling);
  else list.insertBefore(sibling, row);
  [...list.children].forEach((r, i) => { const idx = r.querySelector('.mnm-cat-index'); if (idx) idx.textContent = String(i + 1); });
  mnmSetDirty(true);
}

function mnmPreviewButtonText() {
  const input = document.querySelector('[data-mnm-text="movie_night.suggest.button"]');
  const nextSel = $('mnm-next-category');
  const name = nextSel ? (nextSel.options[nextSel.selectedIndex]?.text ?? '') : '';
  const template = input?.value ?? 'اقترح فيلم السهرة القادم ({category})';
  const rendered = template.replace(/\{category\}/g, name);
  const box = $('mnm-cat-button-preview');
  if (box) box.innerHTML = `<div class="mnm-mock-buttons"><span class="mnm-mock-btn">${mnmEsc(mnmEmojiValue('movie_suggest'))} ${mnmEsc(rendered)}</span></div>`;
}

// ===== Poll tab =====
function mnmTabPoll() {
  const p = mnmData.config.poll;
  const minutes = Math.round(p.durationMs / 60000);
  const presets = [60, 180, 360, 720, 1440, 2880];
  return mnmPollBuilderPanel()
    + mnmPollDraftsPanel()
    + mnmPollResultsPanel()
    + mnmPanel('🗳️ Poll Settings', `
      ${mnmRow('Poll Channel', mnmChannelSelect('poll.channelId', p.channelId, [0]))}
      ${mnmRow('Poll Announcement Role', mnmRoleSelect('poll.announcementRoleId', p.announcementRoleId))}
      ${mnmRow('Poll Results Role', mnmRoleSelect('poll.resultsRoleId', p.resultsRoleId))}
      ${mnmRow('Poll Duration', `
        <select id="mnm-duration-preset" onchange="mnmDurationPreset(this.value)">
          ${presets.map((m) => `<option value="${m}" ${m === minutes ? 'selected' : ''}>${m / 60} Hour${m > 60 ? 's' : ''}</option>`).join('')}
          <option value="custom" ${presets.includes(minutes) ? '' : 'selected'}>Custom Duration</option>
        </select>
        <input type="number" data-mnm-path="poll.durationMs" data-mnm-type="duration-minutes" min="1" max="10080" value="${minutes}"> دقيقة`)}
      ${mnmRow('Allow Vote Changes', mnmCheckbox('poll.allowVoteChanges', p.allowVoteChanges, 'السماح بالتغيير قبل الإغلاق'))}
      ${mnmRow('Minimum Number of Movies', mnmNumberInput('poll.minMovies', p.minMovies, 2, 20))}
      ${mnmRow('Maximum Number of Movies', mnmNumberInput('poll.maxMovies', p.maxMovies, 2, 20))}
      ${mnmRow('Auto Close', mnmCheckbox('poll.autoClose', p.autoClose, 'إغلاق تلقائي عند انتهاء المدة'))}
      ${mnmRow('Automatic Results Publishing', mnmCheckbox('poll.publishResults', p.publishResults, 'نشر النتائج تلقائيًا'))}
      ${mnmRow('Tie Handling (Auto Roulette)', mnmCheckbox('poll.tieAutoRoulette', p.tieAutoRoulette, 'تشغيل العجلة تلقائيًا عند التعادل'))}
      ${mnmRow('Thumbnail URL', `<input type="text" data-mnm-path="poll.thumbnailUrl" data-mnm-type="nullable" value="${mnmEsc(p.thumbnailUrl || '')}" placeholder="https://...">`)}
      ${mnmRow('Main Image URL', `<input type="text" data-mnm-path="poll.imageUrl" data-mnm-type="nullable" value="${mnmEsc(p.imageUrl || '')}" placeholder="https://...">`)}
      ${mnmRow('Closing Image URL', `<input type="text" data-mnm-path="poll.closingImageUrl" data-mnm-type="nullable" value="${mnmEsc(p.closingImageUrl || '')}" placeholder="https://...">`, 'تُرسل تلقائيًا كصورة ختامية بعد آخر رسالة في التصويت.')}
      ${mnmRow('Author Name', `<input type="text" data-mnm-path="poll.authorName" data-mnm-type="nullable" value="${mnmEsc(p.authorName || '')}">`)}
      ${mnmRow('Author Icon URL', `<input type="text" data-mnm-path="poll.authorIconUrl" data-mnm-type="nullable" value="${mnmEsc(p.authorIconUrl || '')}" placeholder="https://...">`, 'يُعرض في معاينة Dashboard؛ Components V2 لا يدعم أيقونة Author داخل Discord.')}
    `)
    + mnmPanel('🎨 Poll Text & Emojis', `
      ${mnmTextRow('movie_night.poll.title')}
      ${mnmTextRow('movie_night.poll.author')}
      ${mnmTextRow('movie_night.poll.option_line')}
      ${mnmTextRow('movie_night.poll.closes_at')}
      ${mnmEmojiRow('movie_poll')}
      ${mnmDetails('Option emojis (1-10)', Array.from({ length: 10 }, (_, i) => mnmEmojiRow(`poll_option_${i + 1}`)).join(''))}
      ${mnmDetails('More emojis', ['movie_hidden', 'movie_tie', 'movie_vote'].map((k) => mnmEmojiRow(k)).join(''))}
      ${mnmColorRow('color.movie_poll')}
    `)
    + mnmPanel('📊 Results & Messages', `
      ${mnmTextRow('movie_night.poll.result_line')}
      ${mnmTextRow('movie_night.poll.no_votes_received')}
      ${mnmTextRow('movie_night.poll.tie_no_winner')}
      ${mnmTextRow('movie_night.poll.results_announcement')}
      ${mnmDetails('Vote feedback', ['vote_success', 'vote_changed', 'vote_same', 'error_closed', 'error_changes_disabled', 'error_invalid_option', 'error_not_found', 'error_no_channel', 'error_channel_missing', 'error_min_movies', 'error_max_movies'].map((k) => mnmTextRow(`movie_night.poll.${k}`)).join(''))}
    `);
}

function mnmDurationPreset(value) {
  const input = document.querySelector('[data-mnm-path="poll.durationMs"]');
  if (input && value !== 'custom') input.value = String(Number(value));
  mnmSetDirty(true);
}

function mnmTextValue(key, fallback = '') {
  return (mnmData.texts || []).find((t) => t.key === key)?.currentValue ?? fallback;
}
function mnmColorValue(key, fallback = '#8e8e8e') {
  return (mnmData.colors || []).find((c) => c.key === key)?.currentValue ?? fallback;
}
function mnmPlainChannelSelect(id, value, types) {
  const list = types ? discordChannels.filter((c) => types.includes(c.type)) : discordChannels;
  return `<select id="${id}"><option value="">— بدون —</option>${list.map((c) => `<option value="${c.id}" ${c.id === value ? 'selected' : ''}>#${mnmEsc(c.name)}</option>`).join('')}</select>`;
}
function mnmPlainRoleSelect(id, value) {
  return `<select id="${id}"><option value="">— بدون —</option>${discordRoles.map((r) => `<option value="${r.id}" ${r.id === value ? 'selected' : ''}>@${mnmEsc(r.name)}</option>`).join('')}</select>`;
}

let mnmPollEditingDraftId = null;
let mnmDragRow = null;

function mnmPollOptionRow(o = {}) {
  return `<div class="mnm-poll-option-row" draggable="true">
    <span class="mnm-drag-handle" title="اسحب للترتيب">⠿</span>
    <span class="mnm-opt-index mnm-cat-index"></span>
    <input class="mnm-opt-name" placeholder="Movie name" value="${mnmEsc(o.movieName || '')}" maxlength="100">
    <input class="mnm-opt-year" type="number" min="1888" max="2100" placeholder="Year" value="${o.releaseYear ?? ''}">
    <input class="mnm-opt-emoji" placeholder="Emoji" value="${mnmEsc(o.emoji || '')}">
    <input class="mnm-opt-poster" placeholder="Poster URL (optional)" value="${mnmEsc(o.posterUrl || '')}">
    <button class="btn-danger" onclick="mnmRemovePollOption(this)" title="حذف">✕</button>
  </div>`;
}

function mnmPollBuilderPanel() {
  const cfg = mnmData.config.poll;
  const minutes = Math.round(cfg.durationMs / 60000);
  return mnmPanel('🎛️ Custom Poll Builder', `
    <div class="panel-desc">نظام تصويت مستقل تمامًا: أنت تكتب أسماء الأفلام يدويًا. اقتراحات الأعضاء لا تُضاف تلقائيًا هنا.</div>
    <div class="form-grid">
      ${mnmRow('Poll Name (internal)', '<input type="text" id="mnm-poll-name" maxlength="100" placeholder="Friday Movie Vote">')}
      ${mnmRow('Title', `<input type="text" id="mnm-poll-title" value="${mnmEsc(mnmTextValue('movie_night.poll.title', '## 🎬 Movie Night Vote'))}">`)}
      ${mnmRow('Color', `<input type="color" id="mnm-poll-color" value="${mnmEsc(mnmColorValue('color.movie_poll', '#8e8e8e'))}">`)}
      ${mnmRow('Thumbnail URL', '<input type="text" id="mnm-poll-thumb" placeholder="https://...">')}
      ${mnmRow('Main Image URL', '<input type="text" id="mnm-poll-image" placeholder="https://...">')}
      ${mnmRow('Author Name', `<input type="text" id="mnm-poll-author" value="${mnmEsc(cfg.authorName || '')}">`)}
      ${mnmRow('Author Icon URL', '<input type="text" id="mnm-poll-author-icon" placeholder="https://...">', 'يظهر في معاينة Dashboard فقط — Components V2 لا يدعم أيقونة Author.')}
      ${mnmRow('Poll Channel', mnmPlainChannelSelect('mnm-poll-channel', cfg.channelId, [0]))}
      ${mnmRow('Duration', `<select onchange="if(this.value!=='custom' && $('mnm-poll-duration')) $('mnm-poll-duration').value=this.value">
        ${[60, 180, 360, 720, 1440, 2880].map((m) => `<option value="${m}" ${m === minutes ? 'selected' : ''}>${m / 60} Hour${m > 60 ? 's' : ''}</option>`).join('')}
        <option value="custom">Custom Duration</option>
      </select>
      <input type="number" id="mnm-poll-duration" min="1" max="10080" value="${minutes}"> دقيقة`)}
      ${mnmRow('Announcement Role', mnmPlainRoleSelect('mnm-poll-announce', cfg.announcementRoleId))}
      ${mnmRow('Results Role', mnmPlainRoleSelect('mnm-poll-results', cfg.resultsRoleId))}
    </div>
    <div class="panel-header" style="margin-top:16px"><div class="panel-title" style="font-size:15px">🎬 Poll Options</div>
      <button class="btn-secondary" onclick="mnmAddPollOption()">➕ Add Option</button>
    </div>
    <div class="mnm-poll-options" id="mnm-poll-options">
      ${Array.from({ length: 4 }, () => mnmPollOptionRow()).join('')}
    </div>
    <div class="btn-row" style="margin-top:14px">
      <button class="btn-secondary" onclick="mnmPreviewBuilder()">👁️ Preview Poll</button>
      <button class="btn-secondary" onclick="mnmSaveDraft()">💾 Save Draft</button>
      <button class="btn-primary" onclick="mnmStartPoll()">🚀 Start Voting</button>
      <button class="btn-danger" onclick="mnmResetBuilder()">↺ Reset</button>
    </div>
  `);
}

function mnmInitPollBuilder() {
  const list = $('mnm-poll-options');
  if (!list) return;
  list.querySelectorAll('.mnm-poll-option-row').forEach((row) => {
    if (row.dataset.dragBound) return;
    row.dataset.dragBound = '1';
    row.addEventListener('dragstart', (e) => {
      mnmDragRow = row;
      row.classList.add('dragging');
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('dragging');
      mnmDragRow = null;
      mnmRenumberPollOptions();
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (!mnmDragRow || mnmDragRow === row) return;
      const rect = row.getBoundingClientRect();
      const after = e.clientY - rect.top > rect.height / 2;
      list.insertBefore(mnmDragRow, after ? row.nextSibling : row);
    });
  });
  mnmRenumberPollOptions();
}

function mnmRenumberPollOptions() {
  document.querySelectorAll('#mnm-poll-options .mnm-poll-option-row').forEach((row, i) => {
    const idx = row.querySelector('.mnm-opt-index');
    if (idx) idx.textContent = String(i + 1);
  });
}

function mnmAddPollOption() {
  const list = $('mnm-poll-options');
  if (!list) return;
  list.insertAdjacentHTML('beforeend', mnmPollOptionRow());
  mnmInitPollBuilder();
}

function mnmRemovePollOption(btn) {
  btn.closest('.mnm-poll-option-row')?.remove();
  mnmRenumberPollOptions();
}

function mnmCollectPollOptions() {
  return [...document.querySelectorAll('#mnm-poll-options .mnm-poll-option-row')]
    .map((row) => ({
      movieName: row.querySelector('.mnm-opt-name').value.trim(),
      releaseYear: Number(row.querySelector('.mnm-opt-year').value) || null,
      emoji: row.querySelector('.mnm-opt-emoji').value.trim() || null,
      posterUrl: row.querySelector('.mnm-opt-poster').value.trim() || null,
    }))
    .filter((o) => o.movieName.length > 0);
}

function mnmCollectBuilderPayload() {
  const design = {
    title: $('mnm-poll-title')?.value.trim() || null,
    authorName: $('mnm-poll-author')?.value.trim() || null,
    authorIconUrl: $('mnm-poll-author-icon')?.value.trim() || null,
    color: $('mnm-poll-color')?.value || null,
    thumbnailUrl: $('mnm-poll-thumb')?.value.trim() || null,
    imageUrl: $('mnm-poll-image')?.value.trim() || null,
  };
  return {
    design,
    options: mnmCollectPollOptions(),
    channelId: $('mnm-poll-channel')?.value || null,
    durationMs: Math.max(1, Number($('mnm-poll-duration')?.value) || 360) * 60000,
    announcementRoleId: $('mnm-poll-announce')?.value || null,
    resultsRoleId: $('mnm-poll-results')?.value || null,
  };
}

async function mnmPreviewBuilder() {
  try {
    const payload = mnmCollectBuilderPayload();
    const res = await api('/api/movie-night/poll/preview', { method: 'POST', body: JSON.stringify(payload) });
    mnmShowModal('Poll Preview', mnmMockVoting(res));
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmSaveDraft() {
  const payload = mnmCollectBuilderPayload();
  const name = ($('mnm-poll-name')?.value ?? '').trim() || payload.design.title || `Poll ${new Date().toLocaleString('ar')}`;
  try {
    const res = await api('/api/movie-night/drafts', {
      method: 'POST',
      body: JSON.stringify({ id: mnmPollEditingDraftId, name, payload }),
    });
    mnmPollEditingDraftId = res.id;
    toast('✅ تم حفظ المسودة', 'success');
    await mnmRefreshDrafts();
  } catch (e) { toast(e.message, 'error'); }
}

function mnmLoadDraft(id) {
  const draft = (mnmData.drafts || []).find((d) => d.id === id);
  if (!draft) { toast('المسودة غير موجودة', 'error'); return; }
  let payload;
  try { payload = JSON.parse(draft.payload); } catch { toast('مسودة تالفة', 'error'); return; }
  mnmPollEditingDraftId = draft.id;
  if ($('mnm-poll-name')) $('mnm-poll-name').value = draft.name;
  const d = payload.design || {};
  if ($('mnm-poll-title')) $('mnm-poll-title').value = d.title || '';
  if ($('mnm-poll-author')) $('mnm-poll-author').value = d.authorName || '';
  if ($('mnm-poll-author-icon')) $('mnm-poll-author-icon').value = d.authorIconUrl || '';
  if ($('mnm-poll-color')) $('mnm-poll-color').value = d.color || '#8e8e8e';
  if ($('mnm-poll-thumb')) $('mnm-poll-thumb').value = d.thumbnailUrl || '';
  if ($('mnm-poll-image')) $('mnm-poll-image').value = d.imageUrl || '';
  if ($('mnm-poll-channel')) $('mnm-poll-channel').value = payload.channelId || '';
  if ($('mnm-poll-duration')) $('mnm-poll-duration').value = String(Math.max(1, Math.round((payload.durationMs || 3600000) / 60000)));
  if ($('mnm-poll-announce')) $('mnm-poll-announce').value = payload.announcementRoleId || '';
  if ($('mnm-poll-results')) $('mnm-poll-results').value = payload.resultsRoleId || '';
  const list = $('mnm-poll-options');
  if (list) {
    list.innerHTML = (payload.options && payload.options.length > 0 ? payload.options : [{}]).map((o) => mnmPollOptionRow(o)).join('');
    mnmInitPollBuilder();
  }
  toast(`تم تحميل المسودة: ${draft.name}`, 'success');
}

async function mnmDeleteDraft(id) {
  if (!(await confirmModal('تأكيد', 'حذف هذه المسودة؟'))) return;
  try {
    await api(`/api/movie-night/drafts/${id}`, { method: 'DELETE' });
    if (mnmPollEditingDraftId === id) mnmPollEditingDraftId = null;
    toast('تم حذف المسودة', 'success');
    await mnmRefreshDrafts();
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmRefreshDrafts() {
  try {
    const res = await api('/api/movie-night/drafts');
    mnmData.drafts = res.drafts || [];
    const box = $('mnm-poll-drafts-body');
    if (box) box.innerHTML = mnmDraftsTableHtml();
  } catch (e) { toast(e.message, 'error'); }
}

function mnmDraftsTableHtml() {
  const drafts = mnmData.drafts || [];
  if (drafts.length === 0) return '<div class="empty">لا توجد مسودات.</div>';
  return `<table class="table"><thead><tr><th>الاسم</th><th>آخر تحديث</th><th>إجراءات</th></tr></thead><tbody>
    ${drafts.map((d) => `<tr>
      <td><strong>${mnmEsc(d.name)}</strong>${mnmPollEditingDraftId === d.id ? ' <span class="badge success">قيد التعديل</span>' : ''}</td>
      <td>${formatDate(d.updated_at)}</td>
      <td class="mnm-actions">
        <button class="btn-secondary" onclick="mnmLoadDraft(${d.id})">📂 تحميل</button>
        <button class="btn-danger" onclick="mnmDeleteDraft(${d.id})">🗑️</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

function mnmPollDraftsPanel() {
  return mnmPanel(`💾 Poll Drafts (${(mnmData.drafts || []).length})`, `<div id="mnm-poll-drafts-body">${mnmDraftsTableHtml()}</div>`, 'مسودات متعددة لتصويتات مستقبلية دون نشرها.');
}

async function mnmStartPoll() {
  const payload = mnmCollectBuilderPayload();
  if (payload.options.length === 0) { toast('أضف اسم فيلم واحدًا على الأقل', 'error'); return; }
  if (!(await confirmModal('بدء التصويت', `سيتم نشر تصويت حقيقي بـ ${payload.options.length} فيلم في قناة التصويت الآن. متابعة؟`))) return;
  try {
    const res = await api('/api/movie-night/poll/create', {
      method: 'POST',
      body: JSON.stringify({ ...payload, draftId: mnmPollEditingDraftId }),
      timeoutMs: 30000,
    });
    toast(`✅ تم نشر التصويت #${res.pollId}`, 'success');
    mnmPollEditingDraftId = null;
    await pageMovieManager();
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmResetBuilder() {
  if (!(await confirmModal('تأكيد', 'مسح حقول المحرر الحالية؟'))) return;
  mnmPollEditingDraftId = null;
  mnmActiveTab = 'poll';
  await pageMovieManager();
}

// ============================================================
// Movie Results — Live Progress Bars & Voter Lists (Admin-only)
// ============================================================
let mnmLivePolls = null;
let mnmPollTimer = null;
let mnmPollInFlight = false;
let mnmLastLiveSync = null;
const mnmExpandedVoters = new Set();

function mnmStopPollsPolling() {
  if (mnmPollTimer) {
    clearInterval(mnmPollTimer);
    mnmPollTimer = null;
  }
}

function mnmStartPollsPolling() {
  mnmStopPollsPolling();
  // Fetch immediately so open polls display real-time admin progress bars & voters
  void mnmRefreshLivePolls();
  mnmPollTimer = setInterval(() => {
    if (!document.getElementById('mnm-polls-live-container')) {
      mnmStopPollsPolling();
      return;
    }
    if (document.hidden) return;
    void mnmRefreshLivePolls();
  }, 4000);
}

async function mnmRefreshLivePolls(manual = false) {
  if (mnmPollInFlight) return;
  const container = document.getElementById('mnm-polls-live-container');
  if (!container) { mnmStopPollsPolling(); return; }
  mnmPollInFlight = true;
  const refreshBtn = document.getElementById('mnm-live-refresh-btn');
  if (manual && refreshBtn) refreshBtn.classList.add('spinning');
  try {
    const res = await api('/api/movie-night/polls/live');
    if (res && res.ok && Array.isArray(res.polls)) {
      const prevPolls = mnmLivePolls;
      mnmLivePolls = res.polls;
      mnmLastLiveSync = res.updatedAt || Date.now();
      mnmApplyLivePollsUpdate(prevPolls, mnmLivePolls);
      const syncEl = document.getElementById('mnm-live-sync-time');
      if (syncEl) syncEl.textContent = new Date(mnmLastLiveSync).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const livePill = document.getElementById('mnm-live-pill');
      if (livePill) livePill.classList.remove('offline');
    }
  } catch (e) {
    const livePill = document.getElementById('mnm-live-pill');
    if (livePill) livePill.classList.add('offline');
    if (manual) toast(e.message || 'تعذّر تحديث بيانات التصويت', 'error');
  } finally {
    mnmPollInFlight = false;
    if (refreshBtn) refreshBtn.classList.remove('spinning');
  }
}

function mnmPollStructureKey(polls) {
  return (polls || []).map((p) => {
    const opts = (p.options || []).map((o) => o.id).join(',');
    return `${p.id}:${p.status}:${p.winner_option_id ?? ''}:${p.tie_event_id ?? ''}:${opts}`;
  }).join('|');
}

function mnmApplyLivePollsUpdate(prevPolls, nextPolls) {
  const container = document.getElementById('mnm-polls-live-container');
  if (!container) return;

  const currentKey = container.dataset.structKey || '';
  const nextKey = mnmPollStructureKey(nextPolls);

  // Full render only if polls/options/statuses structurally changed
  if (!prevPolls || currentKey !== nextKey || !container.querySelector('.mnm-vote-card')) {
    container.dataset.structKey = nextKey;
    container.innerHTML = mnmRenderPollsCardsHtml(nextPolls);
    return;
  }

  // Smooth in-place DOM patch so progress bar width animations and expanded voter lists stay intact
  for (const p of nextPolls) {
    const card = document.querySelector(`.mnm-vote-card[data-poll-id="${p.id}"]`);
    if (!card || !p.results) continue;

    const totalEl = card.querySelector('[data-poll-total]');
    if (totalEl) totalEl.textContent = String(p.results.totalVotes ?? 0);

    const maxVotes = Math.max(0, ...(p.results.entries || []).map((e) => e.votes || 0));
    const closed = p.status === 'closed';
    const votersByOption = p.votersByOption || {};

    for (const entry of p.results.entries || []) {
      const optEl = card.querySelector(`.mnm-vote-option[data-option-id="${entry.optionId}"]`);
      if (!optEl) continue;

      const isWinner = closed && entry.isWinner && (p.winner_option_id == null || entry.optionId === p.winner_option_id);
      const isLeader = !closed && maxVotes > 0 && entry.votes === maxVotes;
      optEl.classList.toggle('is-winner', isWinner);
      optEl.classList.toggle('is-leader', isLeader);

      const pct = Math.max(0, Math.min(100, Number(entry.percent) || 0));
      const barFill = optEl.querySelector('.mnm-progress-fill');
      if (barFill) {
        barFill.style.width = `${pct}%`;
        barFill.setAttribute('aria-valuenow', String(pct));
      }

      const votesEl = optEl.querySelector('[data-opt-votes]');
      if (votesEl) votesEl.textContent = `${entry.votes} ${entry.votes === 1 ? 'صوت' : 'أصوات'}`;

      const pctEl = optEl.querySelector('[data-opt-percent]');
      if (pctEl) pctEl.textContent = `${pct}%`;

      const statusBadgeWrap = optEl.querySelector('[data-opt-badge]');
      if (statusBadgeWrap) {
        statusBadgeWrap.innerHTML = isWinner
          ? '<span class="mnm-opt-tag winner">🏆 الفائز</span>'
          : isLeader
            ? '<span class="mnm-opt-tag leader">▲ المتصدر</span>'
            : '';
      }

      const voters = Array.isArray(votersByOption[entry.optionId]) ? votersByOption[entry.optionId] : [];
      const countEl = optEl.querySelector('[data-voters-count]');
      if (countEl) countEl.textContent = String(voters.length);

      const stackEl = optEl.querySelector('[data-voters-stack]');
      if (stackEl) stackEl.innerHTML = mnmRenderAvatarStackHtml(voters);

      const listEl = optEl.querySelector('[data-voters-list]');
      if (listEl) {
        const prevIds = listEl.dataset.voterIds || '';
        const nextIds = voters.map((v) => v.id).join(',');
        if (prevIds !== nextIds) {
          listEl.dataset.voterIds = nextIds;
          const prevSet = new Set(prevIds ? prevIds.split(',') : []);
          listEl.innerHTML = mnmRenderVoterChipsHtml(voters, prevSet);
        }
      }
    }
  }
}

function mnmToggleVoters(pollId, optionId) {
  const key = `${pollId}:${optionId}`;
  const isOpen = mnmExpandedVoters.has(key);
  if (isOpen) mnmExpandedVoters.delete(key);
  else mnmExpandedVoters.add(key);

  const optEl = document.querySelector(`.mnm-vote-card[data-poll-id="${pollId}"] .mnm-vote-option[data-option-id="${optionId}"]`);
  if (!optEl) return;
  const collapse = optEl.querySelector('.mnm-voters-collapse');
  const toggleBtn = optEl.querySelector('.mnm-voters-toggle');
  const label = optEl.querySelector('[data-toggle-label]');
  const nowOpen = !isOpen;
  if (collapse) collapse.classList.toggle('open', nowOpen);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
  if (label) label.textContent = nowOpen ? 'إخفاء المصوتين' : 'عرض المصوتين';
}

function mnmVoterInitial(name) {
  const s = String(name || '?').trim();
  return s ? s.charAt(0).toUpperCase() : '?';
}

function mnmRenderAvatarStackHtml(voters) {
  if (!voters || voters.length === 0) return '';
  const shown = voters.slice(0, 4);
  const extra = voters.length - shown.length;
  return shown.map((v) => {
    const label = mnmEsc(v.displayName || v.id);
    if (v.avatar) {
      return `<img class="mnm-stack-avatar" src="${mnmEsc(v.avatar)}" alt="${label}" title="${label}" loading="lazy" onerror="this.style.display='none'">`;
    }
    return `<span class="mnm-stack-avatar mnm-avatar-initial" title="${label}">${mnmEsc(mnmVoterInitial(v.displayName))}</span>`;
  }).join('') + (extra > 0 ? `<span class="mnm-stack-more">+${extra}</span>` : '');
}

function mnmRenderVoterChipsHtml(voters, prevSet = null) {
  if (!voters || voters.length === 0) {
    return '<div class="mnm-voters-empty">لا يوجد مصوتون لهذا الفيلم حتى الآن.</div>';
  }
  return voters.map((v) => {
    const name = v.displayName || v.id;
    const isNew = prevSet && !prevSet.has(v.id);
    const initial = mnmEsc(mnmVoterInitial(name));
    const avatarHtml = v.avatar
      ? `<img class="mnm-voter-avatar" src="${mnmEsc(v.avatar)}" alt="${mnmEsc(name)}" loading="lazy" onerror="this.outerHTML='<span class=\\'mnm-voter-avatar mnm-avatar-initial\\'>${initial}</span>'">`
      : `<span class="mnm-voter-avatar mnm-avatar-initial">${initial}</span>`;
    return `<div class="mnm-voter-chip${isNew ? ' is-new' : ''}" data-voter-id="${mnmEsc(v.id)}" title="${mnmEsc(name)}">
      ${avatarHtml}
      <span class="mnm-voter-name">${mnmEsc(name)}</span>
    </div>`;
  }).join('');
}

function mnmRenderOptionEmoji(emoji) {
  if (!emoji) return '';
  const m = /^<(a?):(\w+):(\d{17,20})>$/.exec(String(emoji).trim());
  if (m) {
    return `<img class="mnm-inline-emoji" src="https://cdn.discordapp.com/emojis/${m[3]}.${m[1] ? 'gif' : 'png'}" alt="${mnmEsc(m[2])}">`;
  }
  return `<span class="mnm-opt-emoji-char">${mnmEsc(emoji)}</span>`;
}

function mnmRenderPollsCardsHtml(polls) {
  if (!polls || polls.length === 0) {
    return '<div class="empty">لا توجد تصويتات منشورة بعد.</div>';
  }
  return polls.map((p) => {
    const closed = p.status === 'closed';
    const title = (p.design?.title || `Poll #${p.id}`).replace(/^#+\s*/, '');
    const options = p.options || [];
    const optById = new Map(options.map((o) => [o.id, o]));
    const results = p.results || null;
    const entries = results?.entries || options.map((o) => ({
      optionId: o.id,
      position: o.position,
      movieName: o.movie_name,
      releaseYear: o.release_year,
      votes: 0,
      percent: 0,
      isWinner: false,
    }));
    const maxVotes = Math.max(0, ...entries.map((e) => e.votes || 0));
    const totalVotes = results?.totalVotes ?? 0;
    const winner = closed && results
      ? results.entries.find((e) => e.optionId === p.winner_option_id) ?? results.entries.find((e) => e.isWinner)
      : null;
    const votersByOption = p.votersByOption || {};
    const accentColor = (p.design?.color && /^#[0-9a-fA-F]{6}$/.test(p.design.color)) ? p.design.color : '#8e8e8e';

    const optionsHtml = entries.map((entry) => {
      const opt = optById.get(entry.optionId) || {};
      const pct = Math.max(0, Math.min(100, Number(entry.percent) || 0));
      const isWinner = closed && entry.isWinner && (p.winner_option_id == null || entry.optionId === p.winner_option_id);
      const isLeader = !closed && maxVotes > 0 && entry.votes === maxVotes;
      const voters = Array.isArray(votersByOption[entry.optionId]) ? votersByOption[entry.optionId] : null;
      const voterCount = voters ? voters.length : 0;
      const key = `${p.id}:${entry.optionId}`;
      const isExpanded = mnmExpandedVoters.has(key);
      const posterHtml = opt.poster_url
        ? `<img class="mnm-opt-poster-thumb" src="${mnmEsc(opt.poster_url)}" alt="" loading="lazy" onerror="this.style.display='none'">`
        : '';
      const emojiHtml = opt.emoji ? mnmRenderOptionEmoji(opt.emoji) : `<span class="mnm-opt-rank">${(entry.position ?? 0) + 1}</span>`;
      const showLiveControls = voters !== null;

      return `<div class="mnm-vote-option${isWinner ? ' is-winner' : ''}${isLeader ? ' is-leader' : ''}" data-option-id="${entry.optionId}">
        <div class="mnm-vote-option-top">
          <div class="mnm-vote-movie">
            ${posterHtml}
            ${emojiHtml}
            <div class="mnm-vote-movie-text">
              <span class="mnm-vote-movie-title">${mnmEsc(entry.movieName)}</span>
              ${entry.releaseYear ? `<span class="mnm-vote-movie-year">${mnmEsc(String(entry.releaseYear))}</span>` : ''}
            </div>
            <span data-opt-badge>${isWinner ? '<span class="mnm-opt-tag winner">🏆 الفائز</span>' : isLeader ? '<span class="mnm-opt-tag leader">▲ المتصدر</span>' : ''}</span>
          </div>
          <div class="mnm-vote-stats">
            <span class="mnm-vote-count" data-opt-votes>${entry.votes} ${entry.votes === 1 ? 'صوت' : 'أصوات'}</span>
            <span class="mnm-vote-percent" data-opt-percent>${pct}%</span>
          </div>
        </div>
        <div class="mnm-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
          <div class="mnm-progress-fill" style="width:${pct}%"></div>
        </div>
        ${showLiveControls ? `
        <div class="mnm-voters-bar">
          <button type="button" class="mnm-voters-toggle" aria-expanded="${isExpanded ? 'true' : 'false'}" onclick="mnmToggleVoters(${p.id}, ${entry.optionId})">
            <span class="mnm-voters-stack" data-voters-stack>${mnmRenderAvatarStackHtml(voters)}</span>
            <span data-toggle-label>${isExpanded ? 'إخفاء المصوتين' : 'عرض المصوتين'}</span>
            <span class="mnm-voters-count-pill" data-voters-count>${voterCount}</span>
            <svg class="mnm-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
        </div>
        <div class="mnm-voters-collapse${isExpanded ? ' open' : ''}">
          <div class="mnm-voters-collapse-inner">
            <div class="mnm-voters-grid" data-voters-list data-voter-ids="${mnmEsc(voters.map((v) => v.id).join(','))}">
              ${mnmRenderVoterChipsHtml(voters)}
            </div>
          </div>
        </div>` : ''}
      </div>`;
    }).join('');

    const summaryHtml = closed
      ? (winner
        ? `<div class="mnm-poll-summary winner">🏆 الفائز: <strong>${mnmEsc(winner.movieName)}</strong>${p.tie_event_id ? ' · 🎡 حُسم التعادل بعجلة الحظ' : ''}</div>`
        : (results?.noVotes
          ? '<div class="mnm-poll-summary muted">لم يتم تسجيل أي أصوات في هذا التصويت.</div>'
          : '<div class="mnm-poll-summary warn">🤝 تعادل — لم يُحدد فائز بعد</div>'))
      : '<div class="mnm-poll-summary secret">🔒 النتائج والمصوتون ظاهرون هنا للإدارة فقط — التصويت سري تمامًا للأعضاء في Discord حتى الإغلاق.</div>';

    return `<div class="mnm-vote-card${closed ? ' is-closed' : ' is-open'}" data-poll-id="${p.id}" style="--mnm-poll-accent:${accentColor}">
      <div class="mnm-vote-card-head">
        <div class="mnm-vote-card-title-wrap">
          <h4 class="mnm-vote-card-title">${mnmEsc(title)}</h4>
          <span class="mnm-poll-id">#${p.id}</span>
        </div>
        <div class="mnm-vote-card-badges">
          ${!closed ? '<span class="mnm-status-badge secret">🔒 سري للأعضاء</span>' : ''}
          <span class="mnm-status-badge ${closed ? 'closed' : 'open'}">${closed ? 'مغلق' : 'التصويت مفتوح'}</span>
        </div>
      </div>

      <div class="mnm-vote-meta">
        <span class="mnm-meta-chip">📅 بدأ: <strong>${formatDate(p.created_at)}</strong></span>
        <span class="mnm-meta-chip">⏳ ${closed ? 'أُغلق' : 'ينتهي'}: <strong>${formatDate(p.closed_at || p.closes_at)}</strong></span>
        <span class="mnm-meta-chip">🎬 الأفلام: <strong>${options.length}</strong></span>
        <span class="mnm-meta-chip">👥 إجمالي الأصوات: <strong data-poll-total>${results ? totalVotes : '—'}</strong></span>
      </div>

      ${summaryHtml}

      <div class="mnm-vote-options-list">${optionsHtml}</div>

      ${(!closed || (closed && !winner && results && !results.noVotes)) ? `
      <div class="mnm-vote-card-actions">
        ${!closed ? `<button class="btn-danger" onclick="mnmClosePoll(${p.id})">🛑 Close Now</button>` : ''}
        ${closed && !winner && results && !results.noVotes ? `<button class="btn-primary" onclick="mnmRerunRoulette(${p.id})">🎡 Run Roulette</button>` : ''}
      </div>` : ''}
    </div>`;
  }).join('');
}

function mnmPollResultsPanel() {
  const initialPolls = mnmLivePolls || mnmData.polls || [];
  const structKey = mnmPollStructureKey(initialPolls);
  const syncLabel = mnmLastLiveSync
    ? new Date(mnmLastLiveSync).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'جارٍ المزامنة...';
  return `<div class="panel mnm-results-panel">
    <div class="panel-header mnm-results-header">
      <div class="panel-title">📊 Movie Results</div>
      <div class="mnm-live-controls">
        <span id="mnm-live-pill" class="mnm-live-pill">
          <span class="mnm-live-dot"></span>
          <span>مباشر</span>
          <span class="mnm-live-sep">·</span>
          <span id="mnm-live-sync-time">${mnmEsc(syncLabel)}</span>
        </span>
        <button type="button" id="mnm-live-refresh-btn" class="mnm-icon-btn" title="تحديث الآن" onclick="mnmRefreshLivePolls(true)">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
        </button>
      </div>
    </div>
    <div id="mnm-polls-live-container" data-struct-key="${mnmEsc(structKey)}">
      ${mnmRenderPollsCardsHtml(initialPolls)}
    </div>
  </div>`;
}

async function mnmUploadImage(fileInput, targetId) {
  const file = fileInput?.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) { toast('حجم الصورة أكبر من 5MB', 'error'); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const res = await api('/api/movie-night/upload-image', { method: 'POST', body: JSON.stringify({ dataUrl: reader.result }) });
      const target = $(targetId);
      if (target) { target.value = res.url; mnmSetDirty(true); }
      toast('✅ تم رفع الصورة', 'success');
    } catch (e) { toast(e.message, 'error'); }
  };
  reader.readAsDataURL(file);
}

async function mnmClosePoll(id) {
  if (!(await confirmModal('إغلاق التصويت', `إغلاق التصويت #${id} الآن وإظهار النتائج؟`))) return;
  try {
    await api(`/api/movie-night/poll/${id}/close`, { method: 'POST', body: '{}', timeoutMs: 60000 });
    toast('تم إغلاق التصويت', 'success');
    await pageMovieManager();
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmRerunRoulette(id) {
  if (!(await confirmModal('عجلة الحظ', `تشغيل عجلة الحظ للتصويت #${id}؟`))) return;
  try {
    await api(`/api/movie-night/poll/${id}/roulette`, { method: 'POST', body: '{}', timeoutMs: 60000 });
    toast('تم تشغيل العجلة', 'success');
    await pageMovieManager();
  } catch (e) { toast(e.message, 'error'); }
}

// ===== Roulette tab =====
function mnmTabRoulette() {
  const r = mnmData.config.roulette;
  return mnmPanel('🎡 Movie Roulette Settings', `
      ${mnmRow('Enable / Disable Roulette', mnmCheckbox('roulette.enabled', r.enabled, 'تفعيل العجلة'))}
      ${mnmRow('Run Automatically On Tie', mnmCheckbox('roulette.autoOnTie', r.autoOnTie, 'تلقائي عند التعادل (الوضع الافتراضي)'))}
      ${mnmRow('Roulette Theme', mnmSelectInput('roulette.theme', r.theme, ['blade', 'silver', 'mono']), 'blade = ألوانك المخصصة · silver = الفضي · mono = أبيض/أسود')}
      ${mnmRow('Pointer Style', mnmSelectInput('roulette.pointerStyle', r.pointerStyle, ['triangle', 'arrow', 'diamond']))}
      ${mnmRow('Spin Easing', mnmSelectInput('roulette.easing', r.easing, ['easeOutCubic', 'easeOutQuint', 'easeOutExpo']))}
      ${mnmRow('Spin Duration (ms)', mnmNumberInput('roulette.spinDurationMs', r.spinDurationMs, 1500, 30000, 500))}
      ${mnmRow('Animation Frames', mnmNumberInput('roulette.frames', r.frames, 4, 24))}
      ${mnmRow('Full Spins', mnmNumberInput('roulette.spins', r.spins, 1, 10))}
      ${mnmRow('Spin Sound', mnmCheckbox('roulette.soundEnabled', r.soundEnabled, 'صوت الدوران في معاينة Dashboard'))}
      ${mnmRow('Background Color', `<input type="color" data-mnm-path="roulette.backgroundColor" value="${mnmEsc(r.backgroundColor)}">`)}
      ${mnmRow('Text Color', `<input type="color" data-mnm-path="roulette.textColor" value="${mnmEsc(r.textColor)}">`)}
      ${mnmRow('Segment Colors', r.segmentColors.map((c, i) => `<input type="color" data-mnm-path="roulette.segmentColors.${i}" value="${mnmEsc(c)}">`).join(' '))}
      ${mnmRow('Result Image URL', `<input type="text" data-mnm-path="roulette.resultImageUrl" data-mnm-type="nullable" value="${mnmEsc(r.resultImageUrl || '')}" placeholder="https://...">`)}
    `, 'ألوان الهوية: #2a2a2a · #8e8e8e · #ffffff · #c3c3c3. نتيجة العجلة تُحدد في الباكند بـ crypto.randomInt وتُحفظ قبل عرضها.')
    + mnmPanel('🎨 Roulette Text & Emojis', `
      ${mnmTextRow('movie_night.roulette.title')}
      ${mnmTextRow('movie_night.roulette.tie_list')}
      ${mnmTextRow('movie_night.roulette.spinning')}
      ${mnmTextRow('movie_night.roulette.winner')}
      ${mnmTextRow('movie_night.roulette.footer')}
      ${mnmTextRow('movie_night.roulette.button_run')}
      ${mnmEmojiRow('movie_roulette')}
      ${mnmEmojiRow('movie_winner')}
      ${mnmColorRow('color.movie_roulette')}
    `)
    + mnmPanel('🧪 Test', `<div class="btn-row"><button class="btn-primary" onclick="mnmRunPlayground('test-roulette')">🎡 Test Movie Roulette</button></div><div class="hint">تتحقق الاختبارات من تطابق النتيجة المرئية مع النتيجة المحفوظة في قاعدة البيانات.</div>`);
}

// ===== History tab =====
function mnmTabHistory() {
  const history = mnmData.history || [];
  const ties = (mnmData.tieEvents || []).filter((t) => t.is_test === 0);
  return mnmPanel(`📜 Movie Night History (${history.length})`, history.length === 0 ? '<div class="empty">لا يوجد سجل بعد.</div>' : `
      <table class="table"><thead><tr><th>الفيلم</th><th>الفئة</th><th>التقييمات</th><th>المتوسط</th><th>الاقتراحات</th><th>المشاركون</th><th>الفائز</th><th>العجلة</th><th>التاريخ</th></tr></thead><tbody>
      ${history.map((h) => `<tr>
        <td><strong>${mnmEsc(h.movie_name)}</strong><br><span class="badge ${h.status === 'open' ? 'success' : 'muted'}">${mnmEsc(h.status)}</span></td>
        <td>${mnmEsc(h.category_name || '—')}</td>
        <td>${h.ratings_count}</td>
        <td>${h.average_rating ? h.average_rating.toFixed(2) + ' / 5' : '—'}</td>
        <td>${h.suggestions_count}</td>
        <td>${h.participants ?? '🤫'}</td>
        <td>${h.winner_movie ? `🏆 ${mnmEsc(h.winner_movie)}` : (h.poll_id ? '—' : 'لا تصويت')}</td>
        <td>${h.tie_winner ? `🎡 ${mnmEsc(h.tie_winner)}` : '—'}</td>
        <td>${formatDate(h.started_at)}</td>
      </tr>`).join('')}</tbody></table>`)
    + mnmPanel(`🤝 Tie Events (${ties.length})`, ties.length === 0 ? '<div class="empty">لا توجد أحداث تعادل.</div>' : `
      <table class="table"><thead><tr><th>#</th><th>المتصدرون المتعادلون</th><th>الفائز</th><th>الطريقة</th><th>الوقت</th></tr></thead><tbody>
      ${ties.slice(0, 20).map((t) => {
        let movies = [];
        try { movies = JSON.parse(t.tied_movies || '[]'); } catch { movies = []; }
        return `<tr><td>${t.id}</td><td>${movies.map((m) => mnmEsc(m)).join(' · ')}</td><td>${t.winner_movie ? `🏆 ${mnmEsc(t.winner_movie)}` : '—'}</td><td>${mnmEsc(t.method)}</td><td>${formatDate(t.created_at)}</td></tr>`;
      }).join('')}</tbody></table>`);
}

// ===== Playground tab =====
function mnmTabPlayground() {
  const actions = [
    ['preview-suggestion-dm', '🖼️ Preview Suggestion DM'],
    ['preview-suggestion-embed', '📄 Preview Suggestion Embed'],
    ['test-suggestion-submission', '📨 Test Suggestion Submission'],
    ['preview-attendance-notice', '⚠️ Preview Attendance Notice'],
    ['test-category-rotation', '🧭 Test Category Rotation'],
    ['preview-voting', '🗳️ Preview Poll'],
    ['simulate-vote', '✅ Simulate Vote'],
    ['simulate-vote-change', '🔁 Simulate Vote Change'],
    ['simulate-expiration', '⏰ Simulate Poll Expiration'],
    ['preview-hidden-results', '🤫 Preview Hidden Results'],
    ['preview-final-results', '📊 Preview Final Results'],
    ['simulate-tie', '🤝 Simulate Tie'],
    ['test-roulette', '🎡 Test Movie Roulette'],
    ['test-save-reload', '💾 Test Save & Reload'],
  ];
  return mnmPanel('🧪 Movie Night Playground / Preview & Simulation', `
      <div class="panel-desc">اختبارات حقيقية للخصائص. المحاكاة تستخدم بيانات تجريبية منفصلة ولا تنشر تصويتًا عامًا ولا ترسل منشن رتب حقيقي. زر <strong>Test Movie Suggestion</strong> يرسل رسالة اختبارية إلى قناة الاختبار المحددة (أو قناة الاقتراحات إن لم تُضبط قناة اختبار).</div>
      <div class="mnm-playground-grid">
        ${actions.map(([id, label]) => `<button class="btn-secondary" onclick="mnmRunPlayground('${id}')">${label}</button>`).join('')}
      </div>
    `);
}

async function mnmRunPlayground(action) {
  let box = $('mnm-playground-output');
  if (!box) {
    box = document.createElement('div');
    box.id = 'mnm-playground-output';
    contentArea.appendChild(box);
  }
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  box.innerHTML = `<div class="panel"><div class="loader">⏳ جارٍ تشغيل: ${mnmEsc(action)}...</div></div>`;
  try {
    const res = await api(`/api/movie-night/playground/${action}`, { method: 'POST', body: '{}' });
    box.innerHTML = mnmRenderPlaygroundOutput(action, res);
  } catch (e) {
    box.innerHTML = `<div class="panel"><div class="panel-title">❌ فشل الاختبار</div><div class="panel-desc" style="color:var(--danger)">${mnmEsc(e.message)}</div></div>`;
  }
}

function mnmRenderPlaygroundOutput(action, res) {
  if (!res) return '<div class="panel">لا توجد نتيجة.</div>';
  const lines = (res.lines || []).map((l) => `<li>${mnmMiniMarkdown(l)}</li>`).join('');
  let extra = '';
  if (action === 'preview-voting') extra = mnmMockVoting(res);
  if (action === 'preview-suggestion-dm') extra = mnmMockSuggestion(res);
  if (action === 'preview-suggestion-embed') extra = mnmMockSuggestionEmbed(res);
  if (action === 'preview-attendance-notice') extra = `<div class="mnm-attendance-box ${res.enabled ? '' : 'disabled'}">${mnmEsc(res.text)}${res.enabled ? '' : '<div class="mnm-vars">(disabled — لن يظهر في الـ Modal)</div>'}</div>`;
  if (action === 'test-roulette' && res.gif) extra = `<div class="mnm-roulette-wrap"><img src="${res.gif}" alt="roulette" class="mnm-roulette-img"></div>`;
  if (action === 'test-roulette' && res.resultImageUrl) extra += `<div class="mnm-roulette-wrap"><img src="${mnmEsc(res.resultImageUrl)}" alt="result" class="mnm-roulette-img" onerror="this.style.display='none'"></div>`;
  if (action === 'test-roulette' && res.soundEnabled) extra += '<div class="hint">🔊 صوت الدوران يُشغَّل في المتصفح عند التفعيل (Discord لا يشغّل الصوت تلقائيًا في الرسائل).</div>';
  if (action === 'test-roulette' && res.soundEnabled) mnmPlaySpinSound();
  return `<div class="panel">
    <div class="panel-header"><div class="panel-title">${res.ok ? '✅' : '❌'} ${mnmEsc(action)}</div><span class="badge ${res.ok ? 'success' : 'danger'}">${res.ok ? 'PASS' : 'FAIL'}</span></div>
    ${res.error ? `<div class="panel-desc" style="color:var(--danger)">${mnmEsc(res.error)}</div>` : ''}
    ${lines ? `<ul class="mnm-test-lines">${lines}</ul>` : ''}
    ${extra}
  </div>`;
}

function mnmMiniMarkdown(raw) {
  let t = escapeHtml(raw == null ? '' : String(raw));
  t = t.replace(/&lt;(a?):(\w+):(\d{17,20})&gt;/g, (_m, anim, name, id) => `<img class="mnm-inline-emoji" src="https://cdn.discordapp.com/emojis/${id}.${anim ? 'gif' : 'png'}" alt="${name}">`);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  t = t.replace(/\*([^*]+)\*/g, '<i>$1</i>');
  return t.replace(/\n/g, '<br>');
}

function mnmMockVoting(res) {
  return `<div class="mnm-discord-mock">
    <div class="mnm-mock-accent"></div>
    <div class="mnm-mock-body">
      ${res.authorName ? `<div class="mnm-mock-author">${res.authorIconUrl ? `<img src="${mnmEsc(res.authorIconUrl)}" class="mnm-embed-footer-icon" onerror="this.style.display='none'">` : ''}${mnmEsc(res.authorName)}</div>` : ''}
      <div class="mnm-mock-title">${mnmMiniMarkdown(res.title || '')}</div>
      ${res.thumbnailUrl ? `<img class="mnm-mock-thumb" src="${mnmEsc(res.thumbnailUrl)}" onerror="this.style.display='none'">` : ''}
      <div class="mnm-mock-options">${(res.options || []).map((o) => `<div>${mnmMiniMarkdown(o)}</div>`).join('')}</div>
      <div class="mnm-mock-muted">${mnmMiniMarkdown(res.closesAt || '')}</div>
      ${res.imageUrl ? `<img class="mnm-mock-image" src="${mnmEsc(res.imageUrl)}" onerror="this.style.display='none'">` : ''}
      <div class="mnm-mock-buttons">${(res.buttons || []).map((b) => `<span class="mnm-mock-btn">${mnmEsc(b)}</span>`).join('')}</div>
    </div>
  </div>`;
}

function mnmMockSuggestion(res) {
  const b = res.button || {};
  const modal = res.modal || {};
  return `<div class="mnm-discord-mock">
    <div class="mnm-mock-accent"></div>
    <div class="mnm-mock-body">
      <div class="mnm-mock-title">${mnmEsc(res.title || 'DM Preview')}</div>
      <div class="mnm-mock-buttons"><span class="mnm-mock-btn ${String(b.style || '').toLowerCase()}">${mnmEsc(b.emoji || '')} ${mnmEsc(b.label || '')}</span></div>
      <div class="mnm-mock-modal">
        <div class="mnm-mock-modal-title">${mnmEsc(modal.title || '')}</div>
        ${modal.attendanceNotice ? `<div class="mnm-mock-notice">${mnmEsc(modal.attendanceNotice)}</div>` : ''}
        ${(modal.fields || []).map((f) => `<div class="mnm-mock-field"><label>${mnmEsc(f.label)}${f.required ? ' *' : ''}</label><div class="mnm-mock-input ${f.style === 'paragraph' ? 'paragraph' : ''}">${mnmEsc(f.placeholder || '')}</div></div>`).join('')}
      </div>
      <div class="mnm-mock-muted">${mnmEsc(res.note || '')}</div>
    </div>
  </div>`;
}

function mnmMockSuggestionEmbed(res) {
  const e = res.embed || {};
  const color = typeof e.color === 'number' ? `#${e.color.toString(16).padStart(6, '0')}` : '#8e8e8e';
  return `<div class="mnm-discord-embed" style="border-left-color:${color}">
    <div class="mnm-embed-inner">
      ${e.thumbnail?.url ? `<img class="mnm-embed-thumb" src="${mnmEsc(e.thumbnail.url)}" onerror="this.style.display='none'">` : ''}
      <div class="mnm-embed-title">${mnmEsc(e.title || '')}</div>
      ${e.description ? `<div class="mnm-embed-desc">${mnmEsc(e.description)}</div>` : ''}
      ${(e.fields || []).map((f) => `<div class="mnm-embed-field"><div class="mnm-embed-field-name">${mnmEsc(f.name)}</div><div class="mnm-embed-field-value">${mnmMiniMarkdown(f.value)}</div></div>`).join('')}
      ${e.image?.url ? `<img class="mnm-mock-image" src="${mnmEsc(e.image.url)}" onerror="this.style.display='none'">` : ''}
      <div class="mnm-embed-footer">${e.footer?.icon_url ? `<img src="${mnmEsc(e.footer.icon_url)}" class="mnm-embed-footer-icon" onerror="this.style.display='none'">` : ''}${mnmEsc(e.footer?.text || '')}</div>
    </div>
  </div>`;
}

async function mnmPreviewSuggestionEmbed() {
  try {
    const res = await api('/api/movie-night/playground/preview-suggestion-embed', { method: 'POST', body: '{}' });
    mnmShowModal('Preview Suggestion Embed', mnmMockSuggestionEmbed(res));
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmPreviewAttendance() {
  try {
    const res = await api('/api/movie-night/playground/preview-attendance-notice', { method: 'POST', body: '{}' });
    mnmShowModal('Preview Attendance Notice', `<div class="mnm-attendance-box ${res.enabled ? '' : 'disabled'}">${mnmEsc(res.text)}${res.enabled ? '' : '<div class="mnm-vars">(disabled — لن يظهر في الـ Modal)</div>'}</div>`);
  } catch (e) { toast(e.message, 'error'); }
}

async function mnmPreviewSuggestion() {
  try {
    const res = await api('/api/movie-night/playground/preview-suggestion-dm', { method: 'POST', body: '{}' });
    mnmShowModal('Preview Suggestion DM', mnmMockSuggestion(res));
  } catch (e) { toast(e.message, 'error'); }
}

function mnmShowModal(title, html) {
  let overlay = $('mnm-preview-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'mnm-preview-modal';
    overlay.className = 'modal-overlay hidden';
    overlay.innerHTML = `<div class="modal" style="max-width:760px;max-height:85vh;overflow:auto">
      <h3 id="mnm-preview-title"></h3>
      <div id="mnm-preview-body"></div>
      <div class="modal-actions"><button class="btn-secondary" onclick="document.getElementById('mnm-preview-modal').classList.add('hidden')">إغلاق</button></div>
    </div>`;
    document.body.appendChild(overlay);
  }
  $('mnm-preview-title').textContent = title;
  $('mnm-preview-body').innerHTML = html;
  overlay.classList.remove('hidden');
}

// Optional spin sound for the dashboard roulette tester (Discord can't autoplay audio).
function mnmPlaySpinSound() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const duration = Math.min(6, (mnmData?.config?.roulette?.spinDurationMs ?? 6000) / 1000);
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const t = i / bufferSize;
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2) * 0.25;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    src.connect(filter).connect(ctx.destination);
    src.start();
    src.onended = () => { void ctx.close(); };
  } catch { /* sound is optional */ }
}

init();