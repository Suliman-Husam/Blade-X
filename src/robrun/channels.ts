// ============================================================
// Blade X — Robrun Manager · Session channel utilities
// ============================================================
// The old "Auto Channels" creator was removed. These helpers only
// touch channels that were already recorded for a session, so they
// stay useful for locking/access without creating anything new.
// ============================================================
import {
  ChannelType,
  type Client,
  type ForumChannel,
  type Guild,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import { config } from '../config.js';
import {
  getSessionChannels,
  markSessionChannelsLocked,
} from './featuresDatabase.js';
import { listRobrunParticipants } from './database.js';
import type { RobrunSession } from './types.js';

function getGuild(client: Client): Guild | undefined {
  return client?.guilds?.cache?.get(config.guildId);
}

function logError(action: string, e: unknown): void {
  console.error(`[Robrun] ❌ ${action}:`, e instanceof Error ? e.message : e);
}

/** Grants or removes participant write access in a recorded session text channel. */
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

/** Locks the recorded session channel and archives its forum post (history kept). */
export async function lockRobrunSessionChannels(client: Client, session: RobrunSession): Promise<void> {
  try {
    const guild = getGuild(client);
    const stored = await getSessionChannels(session.id);
    if (!guild || !stored || stored.locked_at) return;

    if (stored.text_channel_id) {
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

export type { ForumChannel };
