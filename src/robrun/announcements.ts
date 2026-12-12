// ============================================================
// Blade X — Robrun Manager · Announcements
// ============================================================
import {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
  type Client,
} from 'discord.js';
import { config } from '../config.js';
import type { RobrunAnnouncement } from './featuresDatabase.js';

export async function sendRobrunAnnouncement(
  client: Client,
  announcement: RobrunAnnouncement,
): Promise<{ ok: boolean; error?: string; messageId?: string }> {
  try {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return { ok: false, error: 'السيرفر غير متاح.' };
    if (!announcement.channel_id) return { ok: false, error: 'لم يتم تحديد قناة الإعلان.' };
    const channel = guild.channels.cache.get(announcement.channel_id);
    if (!channel || !channel.isTextBased()) return { ok: false, error: 'القناة غير موجودة أو غير نصية.' };

    const container = new ContainerBuilder().setAccentColor(0xf59e0b);
    const title = [announcement.emoji, announcement.title].filter(Boolean).join(' ').trim();
    if (title) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}`.slice(0, 4000)));
    }
    if (announcement.content) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(announcement.content.slice(0, 3900)));
    }
    if (announcement.image_url && /^https?:\/\//i.test(announcement.image_url)) {
      try {
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL(announcement.image_url).setDescription('announcement'),
          ),
        );
      } catch {
        /* invalid image URL */
      }
    }

    const components: any[] = [];
    const mention = (announcement.mention ?? '').trim();
    const roleIds = [...mention.matchAll(/<@&(\d{17,20})>/g)].map((m) => m[1]);
    const userIds = [...mention.matchAll(/<@(\d{17,20})>/g)].map((m) => m[1]);
    if (mention) components.push(new TextDisplayBuilder().setContent(mention.slice(0, 3900)));
    components.push(container);

    const sent = await (channel as any).send({
      components,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [], roles: roleIds, users: userIds },
    });
    return { ok: true, messageId: sent.id };
  } catch (e: any) {
    console.error('[Robrun] ❌ announcement send:', e);
    return { ok: false, error: e?.message ?? 'failed' };
  }
}
