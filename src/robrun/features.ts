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

export interface RobrunFeatureConfig {
  autoChannels: {
    enabled: boolean;
    textEnabled: boolean;
    forumEnabled: boolean;
    textChannelName: string;
    forumChannelName: string;
    forumPostName: string;
    textCategoryId: string;
    forumCategoryId: string;
    forumChannelId: string;
    reuseTextChannel: boolean;
    purgeOnStart: boolean;
    lockOnEnd: boolean;
  };
  autoJoin: {
    enabled: boolean;
    voiceChannelIds: string[];
    roleId: string;
    removeOnLeave: boolean;
    removeRoleOnLeave: boolean;
  };
  info: {
    enabled: boolean;
    buttonLabel: string;
    title: string;
    text: string;
    emoji: string;
    imageUrl: string;
    accentColor: string;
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
    types: {
      self_raid: RobrunHelpTypeConfig;
      other_raid: RobrunHelpTypeConfig;
      emergency: RobrunHelpTypeConfig;
    };
    detailsLabel: string;
    successText: string;
    failureText: string;
    cooldownText: string;
  };
  settlement: {
    enabled: boolean;
    title: string;
    level: string;
    areas: RobrunSettlementArea[];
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
  };
  join: {
    confirmEnabled: boolean;
    confirmTitle: string;
    confirmText: string;
    confirmButton: string;
    cancelButton: string;
  };
}

export const DEFAULT_ROBRUN_FEATURES: RobrunFeatureConfig = {
  autoChannels: {
    enabled: false,
    textEnabled: true,
    forumEnabled: true,
    textChannelName: 'robrun-{session_id}',
    forumChannelName: 'rob-run',
    forumPostName: 'ROB RUN · Session #{session_id}',
    textCategoryId: '',
    forumCategoryId: '',
    forumChannelId: '',
    reuseTextChannel: true,
    purgeOnStart: true,
    lockOnEnd: true,
  },
  autoJoin: {
    enabled: false,
    voiceChannelIds: [],
    roleId: '',
    removeOnLeave: false,
    removeRoleOnLeave: true,
  },
  info: {
    enabled: true,
    buttonLabel: 'Info',
    title: 'ROB RUN Info',
    text: 'معلومات عن جلسة ROB RUN الحالية.\nAll the details you need before joining.',
    emoji: 'ℹ️',
    imageUrl: '',
    accentColor: '#5865f2',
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
    detailsLabel: 'تفاصيل إضافية (اختياري)',
    successText: '✅ تم إرسال طلب المساعدة.',
    failureText: '❌ تعذّر إرسال طلب المساعدة.',
    cooldownText: '⏳ انتظر {seconds} ثانية قبل إرسال طلب جديد.',
  },
  settlement: {
    enabled: true,
    title: 'Settlement',
    level: '1',
    areas: [],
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
  },
  join: {
    confirmEnabled: true,
    confirmTitle: 'تأكيد الانضمام إلى ROB RUN',
    confirmText: 'هل تريد الانضمام فعلاً إلى الجلسة الحالية؟',
    confirmButton: 'تأكيد الانضمام',
    cancelButton: 'إلغاء',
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

function settlementAreas(value: unknown): RobrunSettlementArea[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: RobrunSettlementArea[] = [];
  for (const item of value.slice(0, 100)) {
    const raw = asObject(item);
    const id = text(raw.id, '', 64) || `area_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: text(raw.name, `Area ${out.length + 1}`, 120),
      number: integer(raw.number, out.length + 1, 0, 1_000_000),
    });
  }
  return out;
}

/** Deep-merges a patch over the current config and re-validates every field. */
export function normalizeRobrunFeatures(raw: unknown, base: RobrunFeatureConfig = DEFAULT_ROBRUN_FEATURES): RobrunFeatureConfig {
  const root = asObject(raw);
  const d = base;

  const ac = { ...d.autoChannels, ...asObject(root.autoChannels) };
  const aj = { ...d.autoJoin, ...asObject(root.autoJoin) };
  const info = { ...d.info, ...asObject(root.info) };
  const help = { ...d.help, ...asObject(root.help) };
  const helpTypes = { ...((asObject(root.help).types) ?? {}) } as Dict;
  const settlement = { ...d.settlement, ...asObject(root.settlement) };
  const clan = { ...d.clan, ...asObject(root.clan) };
  const join = { ...d.join, ...asObject(root.join) };
  const defaultTypes = d.help.types;

  return {
    autoChannels: {
      enabled: flag(ac.enabled, d.autoChannels.enabled),
      textEnabled: flag(ac.textEnabled, d.autoChannels.textEnabled),
      forumEnabled: flag(ac.forumEnabled, d.autoChannels.forumEnabled),
      textChannelName: text(ac.textChannelName, d.autoChannels.textChannelName, 100),
      forumChannelName: text(ac.forumChannelName, d.autoChannels.forumChannelName, 100),
      forumPostName: text(ac.forumPostName, d.autoChannels.forumPostName, 100),
      textCategoryId: text(ac.textCategoryId, d.autoChannels.textCategoryId, 20),
      forumCategoryId: text(ac.forumCategoryId, d.autoChannels.forumCategoryId, 20),
      forumChannelId: text(ac.forumChannelId, d.autoChannels.forumChannelId, 20),
      reuseTextChannel: flag(ac.reuseTextChannel, d.autoChannels.reuseTextChannel),
      purgeOnStart: flag(ac.purgeOnStart, d.autoChannels.purgeOnStart),
      lockOnEnd: flag(ac.lockOnEnd, d.autoChannels.lockOnEnd),
    },
    autoJoin: {
      enabled: flag(aj.enabled, d.autoJoin.enabled),
      voiceChannelIds: snowflakes(aj.voiceChannelIds, d.autoJoin.voiceChannelIds),
      roleId: text(aj.roleId, d.autoJoin.roleId, 20),
      removeOnLeave: flag(aj.removeOnLeave, d.autoJoin.removeOnLeave),
      removeRoleOnLeave: flag(aj.removeRoleOnLeave, d.autoJoin.removeRoleOnLeave),
    },
    info: {
      enabled: flag(info.enabled, d.info.enabled),
      buttonLabel: text(info.buttonLabel, d.info.buttonLabel, 80),
      title: text(info.title, d.info.title, 256),
      text: text(info.text, d.info.text, 3900),
      emoji: text(info.emoji, d.info.emoji, 100),
      imageUrl: text(info.imageUrl, d.info.imageUrl, 2000),
      accentColor: color(info.accentColor, d.info.accentColor),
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
      types: {
        self_raid: helpType(helpTypes.self_raid, defaultTypes.self_raid),
        other_raid: helpType(helpTypes.other_raid, defaultTypes.other_raid),
        emergency: helpType(helpTypes.emergency, defaultTypes.emergency),
      },
      detailsLabel: text(help.detailsLabel, d.help.detailsLabel, 45),
      successText: text(help.successText, d.help.successText, 500),
      failureText: text(help.failureText, d.help.failureText, 500),
      cooldownText: text(help.cooldownText, d.help.cooldownText, 500),
    },
    settlement: {
      enabled: flag(settlement.enabled, d.settlement.enabled),
      title: text(settlement.title, d.settlement.title, 100),
      level: text(settlement.level, d.settlement.level, 50),
      areas: settlementAreas(settlement.areas),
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
    },
    join: {
      confirmEnabled: flag(join.confirmEnabled, d.join.confirmEnabled),
      confirmTitle: text(join.confirmTitle, d.join.confirmTitle, 256),
      confirmText: text(join.confirmText, d.join.confirmText, 2000),
      confirmButton: text(join.confirmButton, d.join.confirmButton, 80),
      cancelButton: text(join.cancelButton, d.join.cancelButton, 80),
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
