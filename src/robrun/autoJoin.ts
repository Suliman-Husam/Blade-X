// ============================================================
// Blade X — Robrun Manager · Auto Join (voice verification)
// ============================================================
// Entering a monitored voice channel only sends a DM confirmation.
// A player is registered (and a role granted) only after pressing Yes.
// Only roles granted by this system are ever removed.
// ============================================================
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  TextDisplayBuilder,
  type Client,
  type GuildMember,
  type ButtonInteraction,
  type VoiceState,
} from 'discord.js';
import { config } from '../config.js';
import {
  addRobrunParticipant,
  getActiveRobrunSession,
  getRobrunParticipant,
  getRobrunSession,
  getRobrunSettings,
  removeRobrunParticipant,
} from './database.js';
import {
  addAutoJoinGrant,
  clearAutoJoinGrants,
  createVoiceInvite,
  deleteAutoJoinGrant,
  getRobrunFeatures,
  getVoiceInvite,
  listAutoJoinGrants,
  setVoiceInviteStatus,
} from './featuresDatabase.js';
import { resolveEmoji } from './panel.js';
import type { RobrunSession } from './types.js';

function logError(action: string, e: unknown): void {
  console.error(`[Robrun] ❌ auto join ${action}:`, e instanceof Error ? e.message : e);
}

async function resolveMember(client: Client, userId: string): Promise<GuildMember | null> {
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return null;
  return guild.members.cache.get(userId) ?? guild.members.fetch(userId).catch(() => null);
}

async function refreshPanel(client: Client, session: RobrunSession): Promise<void> {
  const { publishRobrunPanel } = await import('./manager.js');
  await publishRobrunPanel(client, session).catch(() => undefined);
}

async function grantAutoJoinRole(client: Client, sessionId: number, userId: string, roleId: string): Promise<void> {
  if (!roleId) return;
  const member = await resolveMember(client, userId);
  if (!member) return;
  // A role the member already had is not ours: never track or remove it.
  if (member.roles.cache.has(roleId)) return;
  try {
    await member.roles.add(roleId, 'ROB RUN player verification');
    await addAutoJoinGrant({ sessionId, userId, roleId });
  } catch (e) {
    logError('grant role', e);
  }
}

/**
 * Same role/consent bookkeeping used by voice verification, exposed for
 * participants added manually from the dashboard.
 */
export async function grantConfiguredAutoJoinRole(
  client: Client,
  sessionId: number,
  userId: string,
): Promise<void> {
  const features = await getRobrunFeatures();
  await grantAutoJoinRole(client, sessionId, userId, features.autoJoin.roleId);
}

/** Removes only roles recorded as granted by this system for the session. */
export async function revokeSessionAutoJoinRoles(
  client: Client,
  sessionId: number,
  userId: string,
): Promise<void> {
  await revokeAutoJoinRole(client, sessionId, userId);
}

async function revokeAutoJoinRole(client: Client, sessionId: number, userId: string, roleId?: string): Promise<void> {
  const grants = (await listAutoJoinGrants(sessionId)).filter(
    (g) => g.user_id === userId && (!roleId || g.role_id === roleId),
  );
  if (grants.length === 0) return;
  const member = await resolveMember(client, userId);
  for (const grant of grants) {
    try {
      if (member?.roles.cache.has(grant.role_id)) {
        await member.roles.remove(grant.role_id, 'ROB RUN session ended');
      }
      await deleteAutoJoinGrant(sessionId, userId, grant.role_id);
    } catch (e) {
      logError('revoke role', e);
    }
  }
}

/** Removes every role this system granted for a session. */
export async function releaseAutoJoinRoles(client: Client, sessionId: number): Promise<void> {
  try {
    const grants = await listAutoJoinGrants(sessionId);
    for (const grant of grants) {
      const member = await resolveMember(client, grant.user_id);
      try {
        if (member?.roles.cache.has(grant.role_id)) {
          await member.roles.remove(grant.role_id, 'ROB RUN session ended');
        }
      } catch (e) {
        logError('release role', e);
      }
    }
    await clearAutoJoinGrants(sessionId);
  } catch (e) {
    logError('release roles', e);
  }
}

function verificationContainer(input: {
  title: string;
  text: string;
  codeLabel: string;
  serverCode: string;
  color?: number;
}): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(input.color ?? 0x5865f2)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${input.title}`),
      new TextDisplayBuilder().setContent(input.text),
      new TextDisplayBuilder().setContent(`**${input.codeLabel}:** \`${input.serverCode || '—'}\``),
    );
}

/** VoiceStateUpdate entry point: sends a DM verification request only. */
export async function handleRobrunVoiceState(
  client: Client,
  oldState: VoiceState,
  newState: VoiceState,
): Promise<void> {
  try {
    const userId = newState.id;
    if (!userId || userId === client.user?.id) return;
    const features = await getRobrunFeatures();
    const cfg = features.autoJoin;
    if (!cfg.enabled || cfg.voiceChannelIds.length === 0) return;

    const wasSelected = !!oldState.channelId && cfg.voiceChannelIds.includes(oldState.channelId);
    const isSelected = !!newState.channelId && cfg.voiceChannelIds.includes(newState.channelId);
    if (wasSelected === isSelected) return;

    const session = await getActiveRobrunSession();
    if (!session || session.expires_at <= Date.now()) return;

    if (isSelected) {
      const member = await resolveMember(client, userId);
      if (!member || member.user.bot) return;
      if (await getRobrunParticipant(session.id, userId)) return;

      const { invite, created } = await createVoiceInvite(session.id, userId);
      if (!created) return;

      try {
        const user = await client.users.fetch(userId);
        const container = verificationContainer({
          title: cfg.title,
          text: cfg.text,
          codeLabel: cfg.serverCodeLabel,
          serverCode: session.server_code,
        });
        const yes = new ButtonBuilder()
          .setCustomId(`robrun:voice:yes:${invite.id}`)
          .setLabel(cfg.yesLabel.slice(0, 80))
          .setStyle(ButtonStyle.Success);
        const no = new ButtonBuilder()
          .setCustomId(`robrun:voice:no:${invite.id}`)
          .setLabel(cfg.noLabel.slice(0, 80))
          .setStyle(ButtonStyle.Secondary);
        const yesEmoji = resolveEmoji(client, cfg.yesEmoji);
        const noEmoji = resolveEmoji(client, cfg.noEmoji);
        if (yesEmoji) { try { yes.setEmoji(yesEmoji); } catch { /* ignore */ } }
        if (noEmoji) { try { no.setEmoji(noEmoji); } catch { /* ignore */ } }
        container.addActionRowComponents(
          new ActionRowBuilder<ButtonBuilder>().addComponents(yes, no),
        );
        const dm = await user.send({
          components: [container],
          flags: MessageFlags.IsComponentsV2,
        });
        await setVoiceInviteStatus(invite.id, 'pending', dm.id);
      } catch (e) {
        await setVoiceInviteStatus(invite.id, 'failed');
        logError('verification DM', e);
      }
      return;
    }

    // Leaving a monitored channel: only applies when the admin enabled it.
    if (!cfg.removeOnLeave) return;
    const participant = await getRobrunParticipant(session.id, userId);
    if (!participant) return;
    const removed = await removeRobrunParticipant(session.id, userId);
    if (cfg.removeRoleOnLeave) await revokeAutoJoinRole(client, session.id, userId);
    if (removed) await refreshPanel(client, session);
  } catch (e) {
    logError('voice state', e);
  }
}

function outcomeContainer(text: string, color: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

/** Yes / No buttons from the verification DM. */
export async function handleVoiceInviteButton(
  interaction: ButtonInteraction,
  client: Client,
  action: 'yes' | 'no',
  inviteId: number,
): Promise<void> {
  const invite = await getVoiceInvite(inviteId);
  if (!invite) {
    await interaction.reply({ content: '❌ الطلب غير موجود.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.user.id !== invite.user_id) {
    await interaction.reply({ content: '❌ هذا الطلب ليس لك.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (invite.status !== 'pending') {
    await interaction.reply({ content: '⚠️ تمت معالجة هذا الطلب مسبقًا.', flags: MessageFlags.Ephemeral });
    return;
  }

  const features = await getRobrunFeatures();
  const cfg = features.autoJoin;
  const session = await getRobrunSession(invite.session_id);
  if (!session || session.status !== 'active' || session.expires_at <= Date.now()) {
    await setVoiceInviteStatus(invite.id, 'expired');
    await interaction.update({ components: [outcomeContainer(cfg.noSessionText, 0xed4245)] });
    return;
  }

  if (action === 'no') {
    await setVoiceInviteStatus(invite.id, 'declined');
    await interaction.update({ components: [outcomeContainer(cfg.rejectText, 0x636366)] });
    return;
  }

  // Acknowledge before role/panel work so Discord's 3s window is respected.
  await interaction.deferUpdate();
  const settings = await getRobrunSettings();
  const member = interaction.member as GuildMember | null;
  const result = await addRobrunParticipant({
    sessionId: session.id,
    userId: interaction.user.id,
    username: interaction.user.username,
    displayName: member?.displayName ?? interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ size: 128, extension: 'png' }),
    addedBy: 'voice_verification',
    source: 'auto_join',
    maxParticipants: settings.max_participants,
  });
  if (result === 'full') {
    await setVoiceInviteStatus(invite.id, 'declined');
    await interaction.editReply({
      components: [outcomeContainer(settings.texts.join_full || '❌ اكتمل العدد.', 0xed4245)],
    });
    return;
  }

  await grantAutoJoinRole(client, session.id, interaction.user.id, cfg.roleId);
  await setVoiceInviteStatus(invite.id, 'accepted');
  await refreshPanel(client, session);
  await interaction.editReply({ components: [outcomeContainer(cfg.successText, 0x57f287)] });
}
