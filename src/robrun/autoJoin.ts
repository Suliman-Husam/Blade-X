// ============================================================
// Blade X — Robrun Manager · Auto Join (voice)
// ============================================================
// Only roles granted by this system are ever removed. A role the
// member already had before registering is never touched.
// ============================================================
import type { Client, GuildMember, VoiceState } from 'discord.js';
import { config } from '../config.js';
import { addRobrunParticipant, getActiveRobrunSession, getRobrunSettings, removeRobrunParticipant } from './database.js';
import { addAutoJoinGrant, clearAutoJoinGrants, deleteAutoJoinGrant, getRobrunFeatures, listAutoJoinGrants } from './featuresDatabase.js';
import { syncParticipantChannelAccess } from './channels.js';
import type { RobrunSession } from './types.js';

async function refreshPanel(client: Client, session: RobrunSession): Promise<void> {
  const { publishRobrunPanel } = await import('./manager.js');
  await publishRobrunPanel(client, session).catch(() => undefined);
}

function logError(action: string, e: unknown): void {
  console.error(`[Robrun] ❌ auto join ${action}:`, e instanceof Error ? e.message : e);
}

async function resolveMember(client: Client, userId: string): Promise<GuildMember | null> {
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return null;
  return guild.members.cache.get(userId) ?? guild.members.fetch(userId).catch(() => null);
}

async function grantAutoJoinRole(client: Client, sessionId: number, userId: string, roleId: string): Promise<void> {
  if (!roleId) return;
  const member = await resolveMember(client, userId);
  if (!member || member.roles.cache.has(roleId)) return; // never touch a pre-existing role
  try {
    await member.roles.add(roleId, 'ROB RUN auto join');
    await addAutoJoinGrant({ sessionId, userId, roleId });
  } catch (e) {
    logError('grant role', e);
  }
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

/** VoiceStateUpdate entry point. */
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
    if (wasSelected === isSelected) return; // moved between selected channels or unrelated ones

    const session = await getActiveRobrunSession();
    if (!session) return;

    if (isSelected) {
      const member = await resolveMember(client, userId);
      if (!member || member.user.bot) return;
      const settings = await getRobrunSettings();
      const result = await addRobrunParticipant({
        sessionId: session.id,
        userId,
        username: member.user.username,
        displayName: member.displayName,
        avatarUrl: member.user.displayAvatarURL({ size: 128, extension: 'png' }),
        addedBy: 'auto_join',
        source: 'auto_join',
        maxParticipants: settings.max_participants,
      });
      if (result === 'full') return;
      await grantAutoJoinRole(client, session.id, userId, cfg.roleId);
      await syncParticipantChannelAccess(client, session.id, userId, true);
      if (result === 'added') await refreshPanel(client, session);
      return;
    }

    if (!cfg.removeOnLeave) return;
    const removed = await removeRobrunParticipant(session.id, userId);
    if (cfg.removeRoleOnLeave) await revokeAutoJoinRole(client, session.id, userId);
    await syncParticipantChannelAccess(client, session.id, userId, false);
    if (removed) await refreshPanel(client, session);
  } catch (e) {
    logError('voice state', e);
  }
}
