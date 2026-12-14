// ============================================================
// Blade X — Robrun Manager · Shared types, defaults & templates
// ============================================================
// This module is self-contained. It does not modify or depend on
// any other feature's settings, tables or text keys.
// ============================================================

export type RobrunSessionStatus = 'active' | 'expired' | 'ended';

export interface RobrunSettings {
  guild_id: string;
  channel_id: string | null;
  panel_message_id: string | null;
  title: string;
  title_emoji: string;
  description: string;
  image_url: string | null;
  image_mime: string | null;
  has_image: boolean;
  button_label: string;
  button_emoji: string;
  button_style: string;
  button_inactive_label: string;
  button_inactive_emoji: string;
  server_code: string;
  max_participants: number;
  footer_text: string;
  texts: Record<string, string>;
  emojis: Record<string, string>;
  created_at: number;
  updated_at: number;
}

export interface RobrunSession {
  id: number;
  guild_id: string;
  server_code: string;
  status: RobrunSessionStatus;
  started_at: number;
  expires_at: number;
  duration_ms: number;
  ended_at: number | null;
  end_reason: string | null;
  panel_channel_id: string | null;
  panel_message_id: string | null;
  created_by: string | null;
  created_at: number;
  participant_count?: number;
}

export interface RobrunParticipant {
  id?: number;
  session_id: number;
  guild_id: string;
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  joined_at: number;
  added_by: string | null;
  registration_source: string;
}

export interface RobrunSettingsPatch {
  channel_id?: string | null;
  panel_message_id?: string | null;
  title?: string;
  title_emoji?: string;
  description?: string;
  image_url?: string | null;
  image_mime?: string | null;
  button_label?: string;
  button_emoji?: string;
  button_style?: string;
  button_inactive_label?: string;
  button_inactive_emoji?: string;
  server_code?: string;
  max_participants?: number;
  footer_text?: string;
  texts?: Record<string, string>;
  emojis?: Record<string, string>;
}

/** Duration of a Robrun session — exactly 7 days / 168 hours. */
export const ROBRUN_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

export const ROBRUN_STATUS_LABEL_KEY: Record<string, string> = {
  active: 'status_active',
  expired: 'status_expired',
  ended: 'status_ended',
  unavailable: 'status_unavailable',
};

export const BUTTON_STYLES = ['Primary', 'Secondary', 'Success', 'Danger'] as const;

// ============================================================
// Default customizable texts
// Every value supports {variables}. Unknown variables are removed
// at render time so Discord never shows "undefined"/"{token}".
// ============================================================
export const DEFAULT_TEXTS: Record<string, string> = {
  // Panel body
  code: '**{code_emoji} Server Code:**\n```\n{server_code}\n```',
  members: '**{members_emoji} Members Joined:** {joined_count}',
  age: '**{time_emoji} Server Age:** {server_age}',
  remaining: '**{time_emoji} Remaining:** {remaining_time}',
  status: '**{status_emoji} Server Status:** {server_status}',

  // Status labels
  status_active: 'Active',
  status_expired: 'Expired',
  status_ended: 'Ended Manually',
  status_unavailable: 'No Server Available',

  // State messages
  unavailable: 'لا يوجد سيرفر متاح حاليًا.\nNo Robrun server is available right now.',
  expired: '⛔ انتهت مدة هذه الجلسة (7 أيام).\nThis Robrun session has expired.',
  ended: '⛔ تم إنهاء هذه الجلسة يدويًا.\nThis Robrun session was ended manually.',

  // Join results (Discord ephemeral)
  join_success:
    '✅ تم تسجيلك في Robrun بنجاح.\n**Members Joined:** {joined_count}\n\nYou have joined this Robrun session.',
  join_already: '⚠️ أنت مسجل بالفعل في هذه الجلسة.\nYou are already registered in this session.',
  join_expired: '❌ انتهت مدة هذه الجلسة. لا يمكن التسجيل الآن.\nThis session has expired.',
  join_unavailable: '❌ لا يوجد سيرفر Robrun متاح حاليًا.\nNo Robrun server is available right now.',
  join_stale: '❌ هذه اللوحة قديمة. استخدم لوحة ROB RUN الحالية.\nThis panel is outdated. Use the current ROB RUN panel.',
  join_full: '❌ اكتمل عدد المشاركين في هذه الجلسة.\nThis session is full.',
  join_error: '❌ تعذّر إكمال التسجيل. حاول مرة أخرى.\nCould not complete registration. Please try again.',

  // Dashboard operation results
  start_success: '✅ تم بدء سيرفر Robrun وبدأ العد من الصفر.',
  end_success: '✅ تم إنهاء سيرفر Robrun مع الاحتفاظ بسجل الجلسة.',
  restart_success: '✅ تم إنشاء دورة جديدة وبدأ العمر من الصفر.',
  add_success: '✅ تمت إضافة العضو إلى الجلسة.',
  add_duplicate: '⚠️ العضو مضاف بالفعل في هذه الجلسة.',
  add_full: '❌ اكتمل العدد الأقصى للمشاركين.',
  remove_success: '✅ تمت إزالة العضو من الجلسة.',
  remove_missing: '⚠️ العضو غير موجود في هذه الجلسة.',

  // Footer
  panel_footer: '-# Blade X · Robrun Manager',

  // Fallbacks
  no_code: '—',
  unknown_member: 'Unknown Member',
};

// ============================================================
// Default customizable emojis
// Supports Unicode, <:name:id> and <a:name:id>. Empty = no emoji.
// ============================================================
export const DEFAULT_EMOJIS: Record<string, string> = {
  title: '🎮',
  status_active: '🟢',
  status_expired: '🔴',
  status_ended: '⚫',
  status_unavailable: '⚪',
  members: '👥',
  time: '⏳',
  code: '🔑',
  join: '🎮',
};

/** Variables shown next to each customizable text in the dashboard. */
export const ROBRUN_VARIABLES: Array<{ key: string; description: string }> = [
  { key: 'server_code', description: 'كود السيرفر الحالي' },
  { key: 'joined_count', description: 'عدد المشاركين في الجلسة' },
  { key: 'server_age', description: 'عمر السيرفر (X Days, Y Hours)' },
  { key: 'remaining_time', description: 'الوقت المتبقي (X Days, Y Hours)' },
  { key: 'started_at', description: 'وقت البداية UTC' },
  { key: 'expires_at', description: 'وقت الانتهاء UTC' },
  { key: 'server_status', description: 'حالة السيرفر (Active/Expired/...)' },
  { key: 'status_emoji', description: 'إيموجي الحالة الحالية' },
  { key: 'members_emoji', description: 'إيموجي عدد المشاركين' },
  { key: 'time_emoji', description: 'إيموجي الوقت' },
  { key: 'code_emoji', description: 'إيموجي الكود' },
  { key: 'title', description: 'عنوان اللوحة' },
  { key: 'guild_name', description: 'اسم السيرفر' },
  { key: 'bot_name', description: 'اسم البوت' },
  { key: 'max_participants', description: 'الحد الأقصى للمشاركين (0 = بلا حد)' },
  { key: 'session_id', description: 'رقم الجلسة' },
  { key: 'age_days', description: 'أيام عمر السيرفر' },
  { key: 'age_hours', description: 'ساعات عمر السيرفر' },
  { key: 'remaining_days', description: 'الأيام المتبقية' },
  { key: 'remaining_hours', description: 'الساعات المتبقية' },
];
