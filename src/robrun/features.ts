// ============================================================
// Blade X — Robrun Manager · Feature configuration
// ============================================================
// Independent JSON configuration for the optional Robrun features.
// Stored in its own table so the existing Robrun settings/schema keep
// working unchanged.
// ============================================================

export interface RobrunHelpTypeConfig {
  label: string;
  emoji: string;
  text: string;
}

export interface RobrunSettlementArea {
  id: string;
  name: string;
  number: number;
}

export interface RobrunInfoPage {
  id: string;
  imageUrl: string;
  title: string;
  description: string;
  emoji: string;
}

export interface RobrunConflictLocation {
  id: string;
  name: string;
}

export interface RobrunFeatureConfig {
  autoJoin: {
    enabled: boolean;
    voiceChannelIds: string[];
    roleId: string;
    removeOnLeave: boolean;
    removeRoleOnLeave: boolean;
    title: string;
    text: string;
    serverCodeLabel: string;
    yesLabel: string;
    noLabel: string;
    yesEmoji: string;
    noEmoji: string;
    successText: string;
    rejectText: string;
    dmFailedText: string;
    noSessionText: string;
  };
  info: {
    enabled: boolean;
    buttonLabel: string;
    emoji: string;
    accentColor: string;
    prevEmoji: string;
    nextEmoji: string;
    pages: RobrunInfoPage[];
  };
  help: {
    enabled: boolean;
    buttonLabel: string;
    buttonEmoji: string;
    channelId: string;
    mentionRoleId: string;
    mentionPlayers: boolean;
    cooldownSeconds: number;
    imageUrl: string;
    accentColor: string;
    title: string;
    titleEmoji: string;
    description: string;
    selectPlaceholder: string;
    typeLabel: string;
    fromLabel: string;
    detailsHeading: string;
    detailsLabel: string;
    footerText: string;
    types: {
      self_raid: RobrunHelpTypeConfig;
      other_raid: RobrunHelpTypeConfig;
      emergency: RobrunHelpTypeConfig;
    };
    successText: string;
    failureText: string;
    cooldownText: string;
    playerOnlyText: string;
  };
  settlement: {
    enabled: boolean;
    title: string;
    emoji: string;
  };
  clan: {
    enabled: boolean;
    buttonLabel: string;
    buttonEmoji: string;
    channelId: string;
    adminRoleIds: string[];
    notifyDm: boolean;
    title: string;
    imageUrl: string;
    accentColor: string;
    playerIdLabel: string;
    successText: string;
    invalidText: string;
    alreadyText: string;
    confirmLabel: string;
    confirmEmoji: string;
    dmTitle: string;
    dmText: string;
    dmConfirmText: string;
    dmPlayerIdText: string;
    dmEmoji: string;
    dmImageUrl: string;
    dmFooter: string;
    dmAccentColor: string;
    dmSuccessText: string;
    dmFailureText: string;
  };
  join: {
    confirmEnabled: boolean;
    confirmTitle: string;
    confirmText: string;
    confirmEmoji: string;
    sessionLabel: string;
    sessionEmoji: string;
    serverCodeLabel: string;
    serverCodeEmoji: string;
    membersLabel: string;
    membersEmoji: string;
    ageLabel: string;
    ageEmoji: string;
    remainingLabel: string;
    remainingEmoji: string;
    statusLabel: string;
    statusEmoji: string;
    confirmButton: string;
    confirmButtonEmoji: string;
    cancelButton: string;
    cancelButtonEmoji: string;
  };
  announcements: {
    activeId: number | null;
  };
  conflict: {
    enabled: boolean;
    title: string;
    emoji: string;
    locationLabel: string;
    timeLabel: string;
    incomeLabel: string;
    leaderLabel: string;
    locations: RobrunConflictLocation[];
    selectedLocationId: string;
    time: number;
    timeFormat: string;
    income: number;
    currency: string;
    leaderMessage: string;
    logoUrl: string;
    imageUrl: string;
    accentColor: string;
    footerText: string;
  };
}

export const DEFAULT_ROBRUN_FEATURES: RobrunFeatureConfig = {
  autoJoin: {
    enabled: false,
    voiceChannelIds: [],
    roleId: '',
    removeOnLeave: false,
    removeRoleOnLeave: true,
    title: 'ROB RUN Player Verification',
    text: 'هل أنت مشارك حاليًا في السيرفر؟\nAre you currently a player in this ROB RUN server?',
    serverCodeLabel: 'Server Code',
    yesLabel: "Yes, I'm a Player",
    noLabel: "No, I'm Not Playing",
    yesEmoji: '✅',
    noEmoji: '❌',
    successText: '✅ تم تأكيد تسجيلك كلاعب في ROB RUN.',
    rejectText: 'تم رفض التسجيل. لن يتم منحك أي رتبة.',
    dmFailedText: '⚠️ تعذّر إرسال رسالة التحقق (الرسائل الخاصة مغلقة).',
    noSessionText: 'لا يوجد سيرفر ROB RUN نشط حاليًا.',
  },
  info: {
    enabled: true,
    buttonLabel: 'Info',
    emoji: 'ℹ️',
    accentColor: '#5865f2',
    prevEmoji: '◀️',
    nextEmoji: '▶️',
    pages: [
      {
        id: 'page_1',
        imageUrl: '',
        title: 'ROB RUN Info',
        description: 'معلومات عن جلسة ROB RUN الحالية.\nAll the details you need before joining.',
        emoji: 'ℹ️',
      },
    ],
  },
  help: {
    enabled: true,
    buttonLabel: 'Emergency Help',
    buttonEmoji: '🚨',
    channelId: '',
    mentionRoleId: '',
    mentionPlayers: true,
    cooldownSeconds: 60,
    imageUrl: '',
    accentColor: '#ed4245',
    title: 'Emergency Help',
    titleEmoji: '🚨',
    description: 'اختر نوع المساعدة ثم أضف تفاصيل إن أردت.',
    selectPlaceholder: 'اختر نوع المساعدة...',
    typeLabel: 'Type',
    fromLabel: 'From',
    detailsHeading: 'Details',
    detailsLabel: 'تفاصيل إضافية (اختياري)',
    footerText: '{date} · {time}',
    types: {
      self_raid: {
        label: 'Self Raid',
        emoji: '🛡️',
        text: 'أتعرض لمحاولة Raid وسرقة الـ Base الخاصة بي.',
      },
      other_raid: {
        label: 'Other Player Raid',
        emoji: '⚔️',
        text: 'لاعب آخر يتعرض لمحاولة Raid وسرقة الـ Base الخاصة به.',
      },
      emergency: {
        label: 'Emergency Help',
        emoji: '🚨',
        text: 'طلب مساعدة طارئة.',
      },
    },
    successText: '✅ تم إرسال طلب المساعدة.',
    failureText: '❌ تعذّر إرسال طلب المساعدة.',
    cooldownText: '⏳ انتظر {seconds} ثانية قبل إرسال طلب جديد.',
    playerOnlyText: '❌ يمكن للاعبين المسجلين في الجلسة الحالية فقط استخدام Emergency Help.',
  },
  settlement: {
    enabled: true,
    title: 'Settlement',
    emoji: '🏘️',
  },
  clan: {
    enabled: true,
    buttonLabel: 'Clan Invite Request',
    buttonEmoji: '📨',
    channelId: '',
    adminRoleIds: [],
    notifyDm: true,
    title: 'Clan Invite Request',
    imageUrl: '',
    accentColor: '#57f287',
    playerIdLabel: 'Game Player ID',
    successText: '✅ تم إرسال طلب دعوة الكلان.',
    invalidText: '❌ Player ID غير صالح.',
    alreadyText: '⚠️ يوجد طلب سابق لهذا الـ Player ID في الجلسة.',
    confirmLabel: 'Invited',
    confirmEmoji: '✅',
    dmTitle: 'Clan Invite Processed',
    dmText: 'تمت معالجة طلب دعوة الكلان الخاص بك.',
    dmConfirmText: '✅ تمت الدعوة إلى الكلان.',
    dmPlayerIdText: 'Game Player ID',
    dmEmoji: '🎉',
    dmImageUrl: '',
    dmFooter: 'Blade X · ROB RUN',
    dmAccentColor: '#57f287',
    dmSuccessText: 'تم إرسال إشعار خاص للعضو.',
    dmFailureText: 'تعذّر إرسال الإشعار الخاص (الرسائل مغلقة).',
  },
  join: {
    confirmEnabled: true,
    confirmTitle: 'تأكيد الانضمام إلى ROB RUN',
    confirmText: 'هل تريد الانضمام فعلاً إلى الجلسة الحالية؟',
    confirmEmoji: '🎮',
    sessionLabel: 'Session',
    sessionEmoji: '🆔',
    serverCodeLabel: 'Server Code',
    serverCodeEmoji: '🔑',
    membersLabel: 'Members Joined',
    membersEmoji: '👥',
    ageLabel: 'Server Age',
    ageEmoji: '⏳',
    remainingLabel: 'Remaining',
    remainingEmoji: '⌛',
    statusLabel: 'Server Status',
    statusEmoji: '📡',
    confirmButton: 'تأكيد الانضمام',
    confirmButtonEmoji: '✅',
    cancelButton: 'إلغاء',
    cancelButtonEmoji: '❌',
  },
  announcements: {
    activeId: null,
  },
  conflict: {
    enabled: false,
    title: 'Conflict',
    emoji: '⚔️',
    locationLabel: 'Location',
    timeLabel: 'Time',
    incomeLabel: 'Clan Income / Hour',
    leaderLabel: 'Clan Leader Message',
    locations: [],
    selectedLocationId: '',
    time: 0,
    timeFormat: 'F',
    income: 0,
    currency: '',
    leaderMessage: '',
    logoUrl: '',
    imageUrl: '',
    accentColor: '#ed4245',
    footerText: 'Blade X · ROB RUN Conflict',
  },
};

type Dict = Record<string, unknown>;

function asObject(value: unknown): Dict {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {};
}

function text(value: unknown, fallback: string, max = 2000): string {
  if (typeof value !== 'string') return fallback;
  return value.slice(0, max);
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function integer(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function number(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function snowflakes(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && /^\d{17,20}$/.test(v)))].slice(0, 50);
}

function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

function helpType(value: unknown, fallback: RobrunHelpTypeConfig): RobrunHelpTypeConfig {
  const raw = asObject(value);
  return {
    label: text(raw.label, fallback.label, 80),
    emoji: text(raw.emoji, fallback.emoji, 100),
    text: text(raw.text, fallback.text, 1000),
  };
}

function infoPages(value: unknown, fallback: RobrunInfoPage[]): RobrunInfoPage[] {
  if (!Array.isArray(value)) return fallback.slice(0, 10);
  const seen = new Set<string>();
  const out: RobrunInfoPage[] = [];
  for (const item of value.slice(0, 10)) {
    const raw = asObject(item);
    const id = (text(raw.id, '', 64).replace(/[^A-Za-z0-9_-]/g, '_')) || `page_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      imageUrl: text(raw.imageUrl, '', 2000),
      title: text(raw.title, `Info ${out.length + 1}`, 256),
      description: text(raw.description, '', 3000),
      emoji: text(raw.emoji, '', 100),
    });
  }
  return out;
}

function conflictLocations(value: unknown, fallback: RobrunConflictLocation[]): RobrunConflictLocation[] {
  if (!Array.isArray(value)) return fallback.slice(0, 100);
  const seen = new Set<string>();
  const out: RobrunConflictLocation[] = [];
  for (const item of value.slice(0, 100)) {
    const raw = asObject(item);
    const id = text(raw.id, '', 64) || `loc_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: text(raw.name, `Location ${out.length + 1}`, 120) });
  }
  return out;
}

/** Deep-merges a patch over the current config and re-validates every field. */
export function normalizeRobrunFeatures(raw: unknown, base: RobrunFeatureConfig = DEFAULT_ROBRUN_FEATURES): RobrunFeatureConfig {
  const root = asObject(raw);
  const d = base;

  const aj = { ...d.autoJoin, ...asObject(root.autoJoin) };
  const info = { ...d.info, ...asObject(root.info) };
  const help = { ...d.help, ...asObject(root.help) };
  const helpTypes = { ...((asObject(root.help).types) ?? {}) } as Dict;
  const settlement = { ...d.settlement, ...asObject(root.settlement) };
  const clan = { ...d.clan, ...asObject(root.clan) };
  const join = { ...d.join, ...asObject(root.join) };
  const announcements = { ...d.announcements, ...asObject(root.announcements) };
  const conflict = { ...d.conflict, ...asObject(root.conflict) };
  const defaultTypes = d.help.types;
  const activeIdRaw = Number(announcements.activeId);
  const activeId = Number.isFinite(activeIdRaw) && activeIdRaw > 0 ? Math.trunc(activeIdRaw) : null;

  return {
    autoJoin: {
      enabled: flag(aj.enabled, d.autoJoin.enabled),
      voiceChannelIds: snowflakes(aj.voiceChannelIds, d.autoJoin.voiceChannelIds),
      roleId: text(aj.roleId, d.autoJoin.roleId, 20),
      removeOnLeave: flag(aj.removeOnLeave, d.autoJoin.removeOnLeave),
      removeRoleOnLeave: flag(aj.removeRoleOnLeave, d.autoJoin.removeRoleOnLeave),
      title: text(aj.title, d.autoJoin.title, 256),
      text: text(aj.text, d.autoJoin.text, 2000),
      serverCodeLabel: text(aj.serverCodeLabel, d.autoJoin.serverCodeLabel, 80),
      yesLabel: text(aj.yesLabel, d.autoJoin.yesLabel, 80),
      noLabel: text(aj.noLabel, d.autoJoin.noLabel, 80),
      yesEmoji: text(aj.yesEmoji, d.autoJoin.yesEmoji, 100),
      noEmoji: text(aj.noEmoji, d.autoJoin.noEmoji, 100),
      successText: text(aj.successText, d.autoJoin.successText, 500),
      rejectText: text(aj.rejectText, d.autoJoin.rejectText, 500),
      dmFailedText: text(aj.dmFailedText, d.autoJoin.dmFailedText, 500),
      noSessionText: text(aj.noSessionText, d.autoJoin.noSessionText, 500),
    },
    info: {
      enabled: flag(info.enabled, d.info.enabled),
      buttonLabel: text(info.buttonLabel, d.info.buttonLabel, 80),
      emoji: text(info.emoji, d.info.emoji, 100),
      accentColor: color(info.accentColor, d.info.accentColor),
      prevEmoji: text(info.prevEmoji, d.info.prevEmoji, 100),
      nextEmoji: text(info.nextEmoji, d.info.nextEmoji, 100),
      pages: infoPages(info.pages, d.info.pages),
    },
    help: {
      enabled: flag(help.enabled, d.help.enabled),
      buttonLabel: text(help.buttonLabel, d.help.buttonLabel, 80),
      buttonEmoji: text(help.buttonEmoji, d.help.buttonEmoji, 100),
      channelId: text(help.channelId, d.help.channelId, 20),
      mentionRoleId: text(help.mentionRoleId, d.help.mentionRoleId, 20),
      mentionPlayers: flag(help.mentionPlayers, d.help.mentionPlayers),
      cooldownSeconds: integer(help.cooldownSeconds, d.help.cooldownSeconds, 0, 86_400),
      imageUrl: text(help.imageUrl, d.help.imageUrl, 2000),
      accentColor: color(help.accentColor, d.help.accentColor),
      title: text(help.title, d.help.title, 256),
      titleEmoji: text(help.titleEmoji, d.help.titleEmoji, 100),
      description: text(help.description, d.help.description, 2000),
      selectPlaceholder: text(help.selectPlaceholder, d.help.selectPlaceholder, 150),
      typeLabel: text(help.typeLabel, d.help.typeLabel, 80),
      fromLabel: text(help.fromLabel, d.help.fromLabel, 80),
      detailsHeading: text(help.detailsHeading, d.help.detailsHeading, 80),
      detailsLabel: text(help.detailsLabel, d.help.detailsLabel, 45),
      footerText: text(help.footerText, d.help.footerText, 200),
      types: {
        self_raid: helpType(helpTypes.self_raid, defaultTypes.self_raid),
        other_raid: helpType(helpTypes.other_raid, defaultTypes.other_raid),
        emergency: helpType(helpTypes.emergency, defaultTypes.emergency),
      },
      successText: text(help.successText, d.help.successText, 500),
      failureText: text(help.failureText, d.help.failureText, 500),
      cooldownText: text(help.cooldownText, d.help.cooldownText, 500),
      playerOnlyText: text(help.playerOnlyText, d.help.playerOnlyText, 500),
    },
    settlement: {
      enabled: flag(settlement.enabled, d.settlement.enabled),
      title: text(settlement.title, d.settlement.title, 100),
      emoji: text(settlement.emoji, d.settlement.emoji, 100),
    },
    clan: {
      enabled: flag(clan.enabled, d.clan.enabled),
      buttonLabel: text(clan.buttonLabel, d.clan.buttonLabel, 80),
      buttonEmoji: text(clan.buttonEmoji, d.clan.buttonEmoji, 100),
      channelId: text(clan.channelId, d.clan.channelId, 20),
      adminRoleIds: snowflakes(clan.adminRoleIds, d.clan.adminRoleIds),
      notifyDm: flag(clan.notifyDm, d.clan.notifyDm),
      title: text(clan.title, d.clan.title, 256),
      imageUrl: text(clan.imageUrl, d.clan.imageUrl, 2000),
      accentColor: color(clan.accentColor, d.clan.accentColor),
      playerIdLabel: text(clan.playerIdLabel, d.clan.playerIdLabel, 45),
      successText: text(clan.successText, d.clan.successText, 500),
      invalidText: text(clan.invalidText, d.clan.invalidText, 500),
      alreadyText: text(clan.alreadyText, d.clan.alreadyText, 500),
      confirmLabel: text(clan.confirmLabel, d.clan.confirmLabel, 80),
      confirmEmoji: text(clan.confirmEmoji, d.clan.confirmEmoji, 100),
      dmTitle: text(clan.dmTitle, d.clan.dmTitle, 256),
      dmText: text(clan.dmText, d.clan.dmText, 2000),
      dmConfirmText: text(clan.dmConfirmText, d.clan.dmConfirmText, 500),
      dmPlayerIdText: text(clan.dmPlayerIdText, d.clan.dmPlayerIdText, 80),
      dmEmoji: text(clan.dmEmoji, d.clan.dmEmoji, 100),
      dmImageUrl: text(clan.dmImageUrl, d.clan.dmImageUrl, 2000),
      dmFooter: text(clan.dmFooter, d.clan.dmFooter, 200),
      dmAccentColor: color(clan.dmAccentColor, d.clan.dmAccentColor),
      dmSuccessText: text(clan.dmSuccessText, d.clan.dmSuccessText, 500),
      dmFailureText: text(clan.dmFailureText, d.clan.dmFailureText, 500),
    },
    join: {
      confirmEnabled: flag(join.confirmEnabled, d.join.confirmEnabled),
      confirmTitle: text(join.confirmTitle, d.join.confirmTitle, 256),
      confirmText: text(join.confirmText, d.join.confirmText, 2000),
      confirmEmoji: text(join.confirmEmoji, d.join.confirmEmoji, 100),
      sessionLabel: text(join.sessionLabel, d.join.sessionLabel, 80),
      sessionEmoji: text(join.sessionEmoji, d.join.sessionEmoji, 100),
      serverCodeLabel: text(join.serverCodeLabel, d.join.serverCodeLabel, 80),
      serverCodeEmoji: text(join.serverCodeEmoji, d.join.serverCodeEmoji, 100),
      membersLabel: text(join.membersLabel, d.join.membersLabel, 80),
      membersEmoji: text(join.membersEmoji, d.join.membersEmoji, 100),
      ageLabel: text(join.ageLabel, d.join.ageLabel, 80),
      ageEmoji: text(join.ageEmoji, d.join.ageEmoji, 100),
      remainingLabel: text(join.remainingLabel, d.join.remainingLabel, 80),
      remainingEmoji: text(join.remainingEmoji, d.join.remainingEmoji, 100),
      statusLabel: text(join.statusLabel, d.join.statusLabel, 80),
      statusEmoji: text(join.statusEmoji, d.join.statusEmoji, 100),
      confirmButton: text(join.confirmButton, d.join.confirmButton, 80),
      confirmButtonEmoji: text(join.confirmButtonEmoji, d.join.confirmButtonEmoji, 100),
      cancelButton: text(join.cancelButton, d.join.cancelButton, 80),
      cancelButtonEmoji: text(join.cancelButtonEmoji, d.join.cancelButtonEmoji, 100),
    },
    announcements: { activeId },
    conflict: {
      enabled: flag(conflict.enabled, d.conflict.enabled),
      title: text(conflict.title, d.conflict.title, 100),
      emoji: text(conflict.emoji, d.conflict.emoji, 100),
      locationLabel: text(conflict.locationLabel, d.conflict.locationLabel, 80),
      timeLabel: text(conflict.timeLabel, d.conflict.timeLabel, 80),
      incomeLabel: text(conflict.incomeLabel, d.conflict.incomeLabel, 80),
      leaderLabel: text(conflict.leaderLabel, d.conflict.leaderLabel, 80),
      locations: conflictLocations(conflict.locations, d.conflict.locations),
      selectedLocationId: text(conflict.selectedLocationId, d.conflict.selectedLocationId, 64),
      time: integer(conflict.time, d.conflict.time, 0, 4_102_444_800_000),
      timeFormat: ['t', 'T', 'd', 'D', 'f', 'F', 'R'].includes(String(conflict.timeFormat))
        ? String(conflict.timeFormat)
        : d.conflict.timeFormat,
      income: number(conflict.income, d.conflict.income, 0, 1_000_000_000),
      currency: text(conflict.currency, d.conflict.currency, 40),
      leaderMessage: text(conflict.leaderMessage, d.conflict.leaderMessage, 1500),
      logoUrl: text(conflict.logoUrl, d.conflict.logoUrl, 2000),
      imageUrl: text(conflict.imageUrl, d.conflict.imageUrl, 2000),
      accentColor: color(conflict.accentColor, d.conflict.accentColor),
      footerText: text(conflict.footerText, d.conflict.footerText, 200),
    },
  };
}

export function hexToInt(value: string, fallback = 0x5865f2): number {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(value || '');
  return m ? Number.parseInt(m[1], 16) : fallback;
}

export function renderFeatureName(template: string, vars: Record<string, string | number>): string {
  return String(template || '').replace(/\{(\w+)\}/g, (_m, key: string) => {
    const value = vars[key];
    return value === undefined || value === null ? '' : String(value);
  }).trim();
}
