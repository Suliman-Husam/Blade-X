// ============================================================
// Blade X · Turso Platform API Client
// Database Usage Monitor — reads REAL usage from Turso.
// 토큰은 백엔드 환경 변수에만 보관하며 프론트엔드로 노출하지 않음.
// ============================================================

export interface TursoMetric {
  used: number | null;
  limit: number | null;
  usedPercent: number | null;
  remaining: number | null;
  status: 'ok' | 'info' | 'warn' | 'critical' | 'unavailable';
}

export interface TursoStorage {
  usedBytes: number | null;
  limitBytes: number | null;
  usedPercent: number | null;
  remainingBytes: number | null;
  status: 'ok' | 'info' | 'warn' | 'critical' | 'unavailable';
}

export interface TursoPlan {
  name: string | null;
  type: string | null;
}

export interface TursoBilling {
  cycleStart: string | null;
  cycleEnd: string | null;
  daysRemaining: number | null;
  lastUpdated: number | null;
  timeline: string | null;
  planId: string | null;
}

export interface TursoHealth {
  connected: boolean;
  lastSuccessfulRequest: number | null;
  responseTimeMs: number | null;
}

export interface TursoUsage {
  available: boolean;
  source: 'turso-platform-api' | 'unavailable';
  error: string | null;
  storage: TursoStorage;
  rowsRead: TursoMetric;
  rowsWritten: TursoMetric;
  syncUsage: TursoMetric;
  plan: TursoPlan;
  billing: TursoBilling;
  health: TursoHealth;
  fetchedAt: number | null;
}

// 기본 임계치 (대시보드에서 커스터마이징 가능, db_usage_settings에 저장)
export const DEFAULT_THRESHOLDS = {
  storage: { info: 50, warn: 70, critical: 85, danger: 95 },
  rowsRead: { info: 50, warn: 70, critical: 85, danger: 95 },
  rowsWritten: { info: 50, warn: 70, critical: 85, danger: 95 },
  syncUsage: { info: 50, warn: 70, critical: 85, danger: 95 },
} as const;

export interface Thresholds {
  storage: { info: number; warn: number; critical: number; danger: number };
  rowsRead: { info: number; warn: number; critical: number; danger: number };
  rowsWritten: { info: number; warn: number; critical: number; danger: number };
  syncUsage: { info: number; warn: number; critical: number; danger: number };
}

const PLATFORM_API_BASE = 'https://api.turso.tech/v1';

function getEnv(name: string): string | undefined {
  return process.env[name] ?? undefined;
}

function extractDatabaseName(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const trimmed = url.trim();
    const protoIdx = trimmed.indexOf('://');
    const hostPart = protoIdx === -1 ? trimmed : trimmed.slice(protoIdx + 3);
    const host = hostPart.split('/')[0].split(':')[0]; // 제거 포트/경로
    const parts = host.split('.');
    // libsql://<db>.<region>.turso.io → 첫 세그먼트가 데이터베이스 이름
    return parts.length > 0 ? parts[0] : null;
  } catch { return null; }
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return 'N/A';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = parseFloat((bytes / Math.pow(k, i)).toFixed(2));
  return `${val} ${sizes[i]}`;
}

function formatNumber(n: number | null): string {
  if (n === null || n === undefined) return 'N/A';
  return n.toLocaleString();
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

function computeStatus(percent: number | null, t: { info: number; warn: number; critical: number; danger: number }): 'ok' | 'info' | 'warn' | 'critical' | 'unavailable' {
  if (percent === null) return 'unavailable';
  if (percent >= t.danger) return 'critical';
  if (percent >= t.critical) return 'warn';      // 85% 경고
  if (percent >= t.warn) return 'warn';          // 70% 중간
  if (percent >= t.info) return 'info';          // 50% 정보
  return 'ok';
}

function pct(used: number | null, limit: number | null): number | null {
  if (used === null || limit === null || limit <= 0) return null;
  return Math.round((used / limit) * 100);
}

// ============================================================
// In-memory cache (짧은 TTL — Turso API 과다 호출 방지)
// ============================================================
interface CacheEntry<T> { data: T; expiresAt: number; }
const cache = new Map<string, CacheEntry<unknown>>();

function cacheGet<T>(key: string): T | null {
  const entry = cache.get(key) as CacheEntry<T> | undefined;
  if (!entry || Date.now() > entry.expiresAt) return null;
  return entry.data;
}
function cacheSet<T>(key: string, data: T, ttlMs: number): void {
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

// ============================================================
// Turso Platform API 호출
// ============================================================
async function tursoFetch(path: string, opts: { signal?: AbortSignal } = {}): Promise<any> {
  const token = getEnv('TURSO_API_TOKEN');
  const org = getEnv('TURSO_ORGANIZATION');
  if (!token || !org) {
    throw new Error('TURSO_API_TOKEN 또는 TURSO_ORGANIZATION 환경 변수가 설정되지 않았습니다.');
  }
  const url = `${PLATFORM_API_BASE}${path}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: opts.signal,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { const j = await res.json(); detail = j?.error ?? detail; } catch { /* ignore */ }
    throw new Error(`Turso API ${res.status}: ${detail}`);
  }
  return await res.json();
}

export function tursoIsConfigured(): boolean {
  return Boolean(getEnv('TURSO_API_TOKEN') && getEnv('TURSO_ORGANIZATION'));
}

// 메트릭 하나를 Turso 사용량 응답에서 추출 (권장 필드 우선, 대안 필드 순서)
function pickMetric(obj: any, candidates: string[]): number | null {
  for (const c of candidates) {
    if (obj && typeof obj[c] === 'number') return obj[c];
  }
  return null;
}

// 현재 요금 주기 사용량 (조직 단위)
async function fetchOrganizationUsage(org: string): Promise<{
  rowsRead: number | null; rowsWritten: number | null; storageBytes: number | null; bytesSynced: number | null;
  cycleStart: string | null; cycleEnd: string | null;
}> {
  const data = await tursoFetch(`/organizations/${org}/usage`);
  const orgData = data?.organization ?? data;
  const usage = orgData?.usage ?? orgData ?? {};
  return {
    rowsRead: pickMetric(usage, ['rows_read', 'rowsRead']),
    rowsWritten: pickMetric(usage, ['rows_written', 'rowsWritten']),
    storageBytes: pickMetric(usage, ['storage_bytes', 'storage', 'size_bytes']),
    bytesSynced: pickMetric(usage, ['bytes_synced', 'bytesSynced']),
    cycleStart: orgData?.billing_cycle_start ?? orgData?.cycleStart ?? null,
    cycleEnd: orgData?.billing_cycle_end ?? orgData?.cycleEnd ?? null,
  };
}

// 계획/할당량
async function fetchPlans(org: string): Promise<{
  storageLimit: number | null; rowsReadLimit: number | null; rowsWrittenLimit: number | null; bytesSyncedLimit: number | null;
  planName: string | null; planType: string | null;
}> {
  const data = await tursoFetch(`/organizations/${org}/plans`);
  const plans = Array.isArray(data) ? data : data?.plans ?? [];
  // 구독 중인 플랜을 찾기 위해 가장 구체적인 항목 사용 (처음 항목 또는 활성 플랜)
  const plan = plans[0] ?? {};
  const quotas = plan?.quotas ?? {};
  return {
    storageLimit: pickMetric(quotas, ['storage', 'storageBytes']),
    rowsReadLimit: pickMetric(quotas, ['rowsRead', 'rows_read']),
    rowsWrittenLimit: pickMetric(quotas, ['rowsWritten', 'rows_written']),
    bytesSyncedLimit: pickMetric(quotas, ['bytesSynced', 'bytes_synced']),
    planName: plan?.name ?? plan?.title ?? null,
    planType: plan?.type ?? null,
  };
}

// الاشتراك الحالي للمنظمة — يجلب timeline و plan id من المصدر الموثوق
async function fetchSubscription(org: string): Promise<{
  planName: string | null; timeline: string | null; planId: string | null; overages: boolean | null;
}> {
  try {
    const data = await tursoFetch(`/organizations/${org}/subscription`);
    const sub = data?.subscription ?? data ?? {};
    return {
      planName: sub?.name ?? sub?.plan ?? null,
      timeline: sub?.timeline ?? null,
      planId: sub?.plan ?? null,
      overages: sub?.overages ?? null,
    };
  } catch { return { planName: null, timeline: null, planId: null, overages: null }; }
}

// 단일 데이터베이스 사용량 (시간 범위)
async function fetchDatabaseUsage(org: string, dbName: string, from: string, to: string): Promise<{
  storageBytes: number | null; rowsRead: number | null; rowsWritten: number | null; bytesSynced: number | null;
}> {
  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  const data = await tursoFetch(`/organizations/${org}/databases/${dbName}/usage?${qs}`);
  const total = data?.total ?? data?.usage ?? data;
  return {
    storageBytes: pickMetric(total, ['storage_bytes', 'storage', 'size_bytes']),
    rowsRead: pickMetric(total, ['rows_read', 'rowsRead']),
    rowsWritten: pickMetric(total, ['rows_written', 'rowsWritten']),
    bytesSynced: pickMetric(total, ['bytes_synced', 'bytesSynced']),
  };
}

// 데이터베이스 정보
async function fetchDatabaseInfo(org: string, dbName: string): Promise<{ createdAt: string | null; location: string | null }> {
  try {
    const data = await tursoFetch(`/organizations/${org}/databases/${dbName}`);
    const db = data?.database ?? data;
    return { createdAt: db?.created_at ?? db?.createdAt ?? null, location: db?.location ?? db?.region ?? null };
  } catch { return { createdAt: null, location: null }; }
}

const CACHE_TTL_USAGE_MS = 5 * 60 * 1000;   // 사용량: 5분
const CACHE_TTL_PLAN_MS = 60 * 60 * 1000;   // 플랜/요금 주기: 1시간

export async function getTursoUsage(opts?: { forceRefresh?: boolean; thresholds?: Thresholds }): Promise<TursoUsage> {
  const force = opts?.forceRefresh ?? false;
  const thresholds = opts?.thresholds ?? DEFAULT_THRESHOLDS;
  const now = Date.now();
  const token = getEnv('TURSO_API_TOKEN');
  const org = getEnv('TURSO_ORGANIZATION');
  const dbUrl = getEnv('TURSO_DATABASE_URL');
  const dbName = extractDatabaseName(dbUrl);

  const empty: TursoUsage = {
    available: false,
    source: 'unavailable',
    error: null,
    storage: { usedBytes: null, limitBytes: null, usedPercent: null, remainingBytes: null, status: 'unavailable' },
    rowsRead: { used: null, limit: null, usedPercent: null, remaining: null, status: 'unavailable' },
    rowsWritten: { used: null, limit: null, usedPercent: null, remaining: null, status: 'unavailable' },
    syncUsage: { used: null, limit: null, usedPercent: null, remaining: null, status: 'unavailable' },
    plan: { name: null, type: null },
    billing: { cycleStart: null, cycleEnd: null, daysRemaining: null, lastUpdated: null, timeline: null, planId: null },
    health: { connected: false, lastSuccessfulRequest: null, responseTimeMs: null },
    fetchedAt: null,
  };

  if (!token || !org) {
    empty.error = 'Turso Platform API가 구성되지 않았습니다. TURSO_API_TOKEN 과 TURSO_ORGANIZATION 환경 변수를 설정하세요.';
    return empty;
  }
  if (!dbName) {
    empty.error = 'TURSO_DATABASE_URL 에서 데이터베이스 이름을 추출할 수 없습니다.';
    return empty;
  }

  const cacheKey = `turso-usage:${org}:${dbName}`;
  if (!force) {
    const cached = cacheGet<TursoUsage>(cacheKey);
    if (cached) return cached;
  }

  const startMs = Date.now();
  let health: TursoHealth = { connected: false, lastSuccessfulRequest: null, responseTimeMs: null };

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const currentMonth = new Date();
    const from = new Date(Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth(), 1)).toISOString();
    const to = new Date(Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth() + 1, 1)).toISOString();

    const [orgUsage, plans, dbUsage, dbInfo, subscription] = await Promise.all([
      fetchOrganizationUsage(org).catch(() => null),
      fetchPlans(org).catch(() => null),
      fetchDatabaseUsage(org, dbName, from, to).catch(() => null),
      dbName ? fetchDatabaseInfo(org, dbName).catch(() => null) : Promise.resolve({ createdAt: null, location: null }),
      fetchSubscription(org).catch(() => null),
    ]);

    clearTimeout(timeoutId);
    const responseTimeMs = Date.now() - startMs;
    health = { connected: true, lastSuccessfulRequest: now, responseTimeMs };

    // 스토리지: 현재 게이지 (요청 시점 값)
    const storageUsed = orgUsage?.storageBytes ?? dbUsage?.storageBytes ?? null;
    const storageLimit = plans?.storageLimit ?? null;
    const storageUsedPercent = pct(storageUsed, storageLimit);

    // Rows Read / Written: 현재 요금 주기 누적
    const rowsReadUsed = orgUsage?.rowsRead ?? dbUsage?.rowsRead ?? null;
    const rowsReadLimit = plans?.rowsReadLimit ?? null;
    const rowsReadPercent = pct(rowsReadUsed, rowsReadLimit);

    const rowsWrittenUsed = orgUsage?.rowsWritten ?? dbUsage?.rowsWritten ?? null;
    const rowsWrittenLimit = plans?.rowsWrittenLimit ?? null;
    const rowsWrittenPercent = pct(rowsWrittenUsed, rowsWrittenLimit);

    // Sync Usage: bytes synced (현재 주기)
    const syncUsed = orgUsage?.bytesSynced ?? dbUsage?.bytesSynced ?? null;
    const syncLimit = plans?.bytesSyncedLimit ?? null;
    const syncPercent = pct(syncUsed, syncLimit);

    // 요금 주기 잔여 일س — Turso Platform API لا توضح تواريخ بدايتها ونهايتها مباشرة
    let daysRemaining: number | null = null;
    let cycleStart: string | null = null;
    let cycleEnd: string | null = null;
    // محاولة قراءة التواريخ من الاستجابة إن كانت موجودة (دفاعياً)
    if (orgUsage?.cycleStart) cycleStart = orgUsage.cycleStart;
    if (orgUsage?.cycleEnd) cycleEnd = orgUsage.cycleEnd;
    // تاريخ الدورة غير متوفر من Turso API مباشرة — نعرض النوع (شهري/سنوي) من الاشتراك بدلاً من تاريخ افتراضي
    if (cycleEnd) {
      const end = new Date(cycleEnd).getTime();
      daysRemaining = Math.max(0, Math.ceil((end - now) / (1000 * 60 * 60 * 24)));
    }

    const result: TursoUsage = {
      available: true,
      source: 'turso-platform-api',
      error: null,
      storage: {
        usedBytes: storageUsed,
        limitBytes: storageLimit,
        usedPercent: storageUsedPercent,
        remainingBytes: storageLimit != null && storageUsed != null ? Math.max(0, storageLimit - storageUsed) : null,
        status: computeStatus(storageUsedPercent, thresholds.storage),
      },
      rowsRead: {
        used: rowsReadUsed,
        limit: rowsReadLimit,
        usedPercent: rowsReadPercent,
        remaining: rowsReadLimit != null && rowsReadUsed != null ? Math.max(0, rowsReadLimit - rowsReadUsed) : null,
        status: computeStatus(rowsReadPercent, thresholds.rowsRead),
      },
      rowsWritten: {
        used: rowsWrittenUsed,
        limit: rowsWrittenLimit,
        usedPercent: rowsWrittenPercent,
        remaining: rowsWrittenLimit != null && rowsWrittenUsed != null ? Math.max(0, rowsWrittenLimit - rowsWrittenUsed) : null,
        status: computeStatus(rowsWrittenPercent, thresholds.rowsWritten),
      },
      syncUsage: {
        used: syncUsed,
        limit: syncLimit,
        usedPercent: syncPercent,
        remaining: syncLimit != null && syncUsed != null ? Math.max(0, syncLimit - syncUsed) : null,
        status: computeStatus(syncPercent, thresholds.syncUsage),
      },
      plan: { name: subscription?.planName ?? plans?.planName ?? null, type: plans?.planType ?? null },
      billing: { cycleStart, cycleEnd, daysRemaining, lastUpdated: now, timeline: subscription?.timeline ?? null, planId: subscription?.planId ?? null },
      health: { ...health, responseTimeMs },
      fetchedAt: now,
    };
    cacheSet(cacheKey, result, CACHE_TTL_USAGE_MS);
    return result;
  } catch (e: any) {
    health = { connected: false, lastSuccessfulRequest: null, responseTimeMs: Date.now() - startMs };
    empty.error = e?.message ?? 'Turso 사용량 조회에 실패했습니다.';
    empty.health = health;
    return empty;
  }
}

export { formatBytes, formatNumber };
