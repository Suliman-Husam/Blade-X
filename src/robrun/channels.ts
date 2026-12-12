// ============================================================
// Blade X — Robrun Manager · Session channels
// ============================================================
// Creates/reuses the text channel and forum post for a session.
// All Discord failures are contained here: a channel problem must
// never break the Robrun session itself.
// ============================================================
import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type ForumChannel,
  type Guild,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import { config } from '../config.js';
import { renderFeatureName } from './features.js';
import {
  getLatestSessionChannels,
  getRobrunFeatures,
  getSessionChannels,
  markSessionChannelsLocked,
  upsertSessionChannels,
} from './featuresDatabase.js';
import { getRobrunSettings, listRobrunParticipants } from './database.js';
import type { RobrunSession } from './types.js';

function getGuild(client: Client): Guild | undefined {
  return client?.guilds?.cache?.get(config.guildId);
}

function logError(action: string, e: unknown): void {
  console.error(`[Robrun] ❌ ${action}:`, e instanceof Error ? e.message : e);
}

function channelName(template: string, session: RobrunSession, index: number): string {
  const name = renderFeatureName(template, {
    session_id: session.id,
    number: index,
    code: session.server_code ?? '',
  }).replace(/[^\p{L}\p{N}_\- ]/gu, '').trim();
  return (name || `robrun-${session.id}`).slice(0, 100);
}

/** Grants a participant write access to the session text channel. */
export async function syncParticipantChannelAccess(
  client: Client,
  sessionId: number,
  userId: string,
  allow: boolean,
): Promise<void> {
  try {
    const guild = getGuild(client);
    const channels = await getSessionChannels(sessionId);
    if (!guild || !channels?.text_channel_id) return;
    const channel = guild.channels.cache.get(channels.text_channel_id);
    if (!channel || !channel.isTextBased()) return;
    if (allow) {
      await (channel as TextChannel).permissionOverwrites.edit(userId, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      });
    } else {
      await (channel as TextChannel).permissionOverwrites.delete(userId).catch(() => undefined);
    }
  } catch (e) {
    logError('sync participant channel access', e);
  }
}

async function purgeTextChannel(channel: TextChannel): Promise<void> {
  for (let i = 0; i < 10; i++) {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!messages || messages.size === 0) return;
    if (messages.size === 1) {
      await messages.first()?.delete().catch(() => undefined);
      continue;
    }
    await channel.bulkDelete(messages, true).catch(() => undefined);
  }
}

function textOverwrites(guild: Guild) {
  const me = guild.members.me;
  const overwrites: Array<{ id: string; allow?: bigint[]; deny?: bigint[] }> = [
    {
      id: guild.roles.everyone.id,
      allow: [PermissionFlagsBits.ViewChannel],
      deny: [PermissionFlagsBits.SendMessages],
    },
  ];
  if (me) {
    overwrites.push({
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ManageChannels,
      ],
    });
  }
  return overwrites;
}

async function ensureTextChannel(
  guild: Guild,
  session: RobrunSession,
  name: string,
): Promise<TextChannel | null> {
  const features = await getRobrunFeatures();
  const cfg = features.autoChannels;
  const previous = await getLatestSessionChannels();
  const panelChannelId = (await getRobrunSettings()).channel_id;

  let channel: TextChannel | null = null;
  if (cfg.reuseTextChannel && previous?.text_channel_id && previous.text_channel_id !== panelChannelId) {
    const found = guild.channels.cache.get(previous.text_channel_id);
    if (found && found.type === ChannelType.GuildText) channel = found as TextChannel;
  }

  if (!channel) {
    channel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: cfg.textCategoryId || undefined,
      permissionOverwrites: textOverwrites(guild),
      reason: `ROB RUN session #${session.id}`,
    }) as TextChannel;
  } else {
    await channel.setName(name).catch((e) => logError('rename text channel', e));
    if (cfg.textCategoryId) await channel.setParent(cfg.textCategoryId).catch(() => undefined);
    await channel.permissionOverwrites.edit(guild.roles.everyone, {
      ViewChannel: true,
      SendMessages: false,
    }).catch(() => undefined);
    const me = guild.members.me;
    if (me) {
      await channel.permissionOverwrites.edit(me.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        ManageMessages: true,
      }).catch(() => undefined);
    }
    if (cfg.purgeOnStart) await purgeTextChannel(channel);
  }

  // Existing participants keep write access in a reused channel.
  for (const p of await listRobrunParticipants(session.id)) {
    await channel.permissionOverwrites.edit(p.user_id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
    }).catch(() => undefined);
  }
  return channel;
}

async function ensureForumPost(
  guild: Guild,
  session: RobrunSession,
  forumName: string,
  postName: string,
): Promise<{ forumId: string; threadId: string } | null> {
  const features = await getRobrunFeatures();
  const cfg = features.autoChannels;
  if (!cfg.forumEnabled) return null;

  const current = await getSessionChannels(session.id);
  const previous = current ?? await getLatestSessionChannels();

  let forum: ForumChannel | null = null;
  const wantedForumId = cfg.forumChannelId || previous?.forum_channel_id || '';
  if (wantedForumId) {
    const found = guild.channels.cache.get(wantedForumId)
      ?? await guild.channels.fetch(wantedForumId).catch(() => null);
    if (found && found.type === ChannelType.GuildForum) forum = found as ForumChannel;
  }
  if (!forum) {
    forum = await guild.channels.create({
      name: forumName,
      type: ChannelType.GuildForum,
      parent: cfg.forumCategoryId || undefined,
      reason: 'ROB RUN forum',
    }) as ForumChannel;
  }

  if (current?.forum_thread_id) {
    const existing = guild.channels.cache.get(current.forum_thread_id)
      ?? await guild.channels.fetch(current.forum_thread_id).catch(() => null);
    if (existing) return { forumId: forum.id, threadId: current.forum_thread_id };
  }

  const thread = await forum.threads.create({
    name: postName.slice(0, 100),
    message: {
      content: `ROB RUN session **#${session.id}**${session.server_code ? ` · code \`${session.server_code}\`` : ''}`,
    },
    reason: `ROB RUN session #${session.id}`,
  });
  return { forumId: forum.id, threadId: thread.id };
}

/** Creates or refreshes the channels attached to a newly started session. */
export async function setupRobrunSessionChannels(client: Client, session: RobrunSession): Promise<void> {
  try {
    const features = await getRobrunFeatures();
    if (!features.autoChannels.enabled) return;
    const guild = getGuild(client);
    if (!guild) return;

    let textChannelId: string | null = null;
    let forumChannelId: string | null = null;
    let forumThreadId: string | null = null;

    if (features.autoChannels.textEnabled) {
      const channel = await ensureTextChannel(
        guild,
        session,
        channelName(features.autoChannels.textChannelName, session, session.id),
      ).catch((e) => { logError('text channel setup', e); return null; });
      textChannelId = channel?.id ?? null;
    }

    if (features.autoChannels.forumEnabled) {
      const post = await ensureForumPost(
        guild,
        session,
        channelName(features.autoChannels.forumChannelName, session, session.id),
        channelName(features.autoChannels.forumPostName, session, session.id),
      ).catch((e) => { logError('forum setup', e); return null; });
      forumChannelId = post?.forumId ?? null;
      forumThreadId = post?.threadId ?? null;
    }

    await upsertSessionChannels({
      sessionId: session.id,
      textChannelId,
      forumChannelId,
      forumThreadId,
    });
  } catch (e) {
    logError('session channel setup', e);
  }
}

/** Locks the session channel and archives its forum post (history is kept). */
export async function lockRobrunSessionChannels(client: Client, session: RobrunSession): Promise<void> {
  try {
    const features = await getRobrunFeatures();
    const guild = getGuild(client);
    const stored = await getSessionChannels(session.id);
    if (!guild || !stored || stored.locked_at) return;

    if (features.autoChannels.lockOnEnd && stored.text_channel_id) {
      const channel = guild.channels.cache.get(stored.text_channel_id);
      if (channel && channel.type === ChannelType.GuildText) {
        const text = channel as TextChannel;
        await text.permissionOverwrites.edit(guild.roles.everyone, {
          ViewChannel: true,
          SendMessages: false,
        }).catch(() => undefined);
        for (const p of await listRobrunParticipants(session.id)) {
          await text.permissionOverwrites.edit(p.user_id, {
            ViewChannel: true,
            SendMessages: false,
          }).catch(() => undefined);
        }
      }
    }

    if (stored.forum_thread_id) {
      const thread = (guild.channels.cache.get(stored.forum_thread_id)
        ?? await guild.channels.fetch(stored.forum_thread_id).catch(() => null)) as ThreadChannel | null;
      if (thread) {
        await thread.setLocked(true).catch(() => undefined);
        await thread.setArchived(true).catch(() => undefined);
      }
    }
    await markSessionChannelsLocked(session.id);
  } catch (e) {
    logError('lock session channels', e);
  }
}
