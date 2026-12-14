// ============================================================
// Blade X — Robrun Manager · Discord interactions
// ============================================================
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  Events,
  MessageFlags,
  TextDisplayBuilder,
  type ButtonInteraction,
  type Client,
  type Interaction,
} from 'discord.js';
import { config } from '../config.js';
import {
  countRobrunParticipants,
  getActiveRobrunSession,
  getRobrunSettings,
} from './database.js';
import { getRobrunFeatures } from './featuresDatabase.js';
import { handleRobrunFeatureInteraction } from './featuresInteractions.js';
import { handleRobrunVoiceState, handleVoiceInviteButton } from './autoJoin.js';
import { formatAgeAndRemaining, getEffectiveStatus, resolveEmoji } from './panel.js';
import { joinRobrunSession, startRobrunScheduler } from './manager.js';

const JOIN_CUSTOM_ID = 'robrun:join';

function simpleContainer(text: string, color = 0x5865f2): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

async function showJoinConfirmation(
  interaction: ButtonInteraction,
  client: Client,
): Promise<void> {
  const features = await getRobrunFeatures();
  const session = await getActiveRobrunSession();
  const settings = await getRobrunSettings();
  if (!session) {
    const result = await joinRobrunSession(client, {
      userId: interaction.user.id,
      username: interaction.user.username,
      displayName: interaction.member && 'displayName' in interaction.member
        ? String((interaction.member as any).displayName ?? interaction.user.username)
        : interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL({ size: 128, extension: 'png' }),
      messageId: interaction.message?.id ?? null,
      isBot: interaction.user.bot,
    });
    await interaction.reply({ content: result.message || '❌ لا يوجد سيرفر متاح.', flags: MessageFlags.Ephemeral });
    return;
  }

  const joinedCount = await countRobrunParticipants(session.id);
  const status = getEffectiveStatus(session);
  const active = status === 'active';
  const times = formatAgeAndRemaining(
    Math.max(0, Date.now() - session.started_at),
    Math.max(0, session.expires_at - Date.now()),
  );

  const j = features.join;
  const emoji = (raw: string): string => resolveEmoji(client, raw);
  const line = (rawEmoji: string, label: string, value: string): string => {
    const e = emoji(rawEmoji);
    return `**${e ? `${e} ` : ''}${label}:** ${value}`;
  };
  const statusText = active
    ? settings.texts.status_active || 'Active'
    : settings.texts[`status_${status}`] || status;

  const container = new ContainerBuilder()
    .setAccentColor(active ? 0x57f287 : 0xed4245)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${[emoji(j.confirmEmoji), j.confirmTitle].filter(Boolean).join(' ')}`.slice(0, 4000),
      ),
      new TextDisplayBuilder().setContent(j.confirmText.slice(0, 1900)),
      new TextDisplayBuilder().setContent([
        line(j.sessionEmoji, j.sessionLabel, `#${session.id}`),
        line(j.serverCodeEmoji, j.serverCodeLabel, `\`${session.server_code || settings.server_code || '—'}\``),
        line(j.membersEmoji, j.membersLabel, String(joinedCount)),
        line(j.ageEmoji, j.ageLabel, times.age),
        line(j.remainingEmoji, j.remainingLabel, times.remaining),
        line(j.statusEmoji, j.statusLabel, statusText),
      ].join('\n')),
    );

  const confirm = new ButtonBuilder()
    .setCustomId(`robrun:join:confirm:${session.id}`)
    .setLabel(j.confirmButton.slice(0, 80))
    .setStyle(ButtonStyle.Success)
    .setDisabled(!active);
  const cancel = new ButtonBuilder()
    .setCustomId('robrun:join:cancel')
    .setLabel(j.cancelButton.slice(0, 80))
    .setStyle(ButtonStyle.Secondary);
  const confirmEmoji = emoji(j.confirmButtonEmoji);
  const cancelEmoji = emoji(j.cancelButtonEmoji);
  if (confirmEmoji) { try { confirm.setEmoji(confirmEmoji); } catch { /* ignore */ } }
  if (cancelEmoji) { try { cancel.setEmoji(cancelEmoji); } catch { /* ignore */ } }
  container.addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(confirm, cancel),
  );

  await interaction.reply({
    components: [container],
    flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
  });
}

async function performJoin(
  interaction: ButtonInteraction,
  client: Client,
  expectedSessionId?: number,
  panelMessageId?: string | null,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await joinRobrunSession(client, {
    userId: interaction.user.id,
    username: interaction.user.username,
    displayName: interaction.member && 'displayName' in interaction.member
      ? String((interaction.member as any).displayName ?? interaction.user.username)
      : interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ size: 128, extension: 'png' }),
    // The ephemeral confirmation message is not the panel message.
    messageId: panelMessageId ?? null,
    isBot: interaction.user.bot,
    expectedSessionId: expectedSessionId ?? null,
  });

  const fallback: Record<string, string> = {
    added: `✅ تم تسجيلك. عدد المشاركين الآن: ${result.joinedCount}`,
    duplicate: '⚠️ أنت مسجل بالفعل في هذه الجلسة.',
    full: '❌ اكتمل عدد المشاركين.',
    expired: '❌ انتهت مدة هذه الجلسة.',
    ended: '❌ تم إنهاء هذه الجلسة.',
    unavailable: '❌ لا يوجد سيرفر Robrun متاح حاليًا.',
    stale: '❌ هذه اللوحة لم تعد فعالة.',
    error: '❌ تعذّر إكمال التسجيل.',
  };
  const content = (result.message || '').trim() || fallback[result.outcome] || fallback.error;
  await interaction.editReply({ content });
}

async function handleJoin(interaction: ButtonInteraction, client: Client): Promise<void> {
  if (interaction.guildId !== config.guildId) {
    await interaction.reply({ content: '❌ هذا الزر لا يخص هذا السيرفر.', flags: MessageFlags.Ephemeral });
    return;
  }

  const id = interaction.customId;
  if (id === 'robrun:join:cancel') {
    await interaction.update({
      components: [simpleContainer('تم إلغاء الانضمام.', 0x636366)],
    });
    return;
  }
  if (id.startsWith('robrun:join:confirm:')) {
    const expected = Number(id.split(':')[3]);
    await performJoin(interaction, client, Number.isFinite(expected) ? expected : undefined, null);
    return;
  }

  const features = await getRobrunFeatures();
  if (features.join.confirmEnabled) {
    await showJoinConfirmation(interaction, client);
    return;
  }
  await performJoin(interaction, client, undefined, interaction.message?.id ?? null);
}

export function registerRobrun(client: Client): void {
  client.on(Events.InteractionCreate, async (interaction: Interaction) => {
    const customId = (interaction as any).customId as string | undefined;
    if (!customId?.startsWith('robrun:')) return;

    try {
      if (interaction.isButton() && customId.startsWith('robrun:voice:')) {
        const [, , action, id] = customId.split(':');
        if (action === 'yes' || action === 'no') {
          await handleVoiceInviteButton(interaction, client, action, Number(id));
          return;
        }
      }
      if (await handleRobrunFeatureInteraction(interaction, client)) return;
      if (interaction.isButton() && customId.startsWith(JOIN_CUSTOM_ID)) {
        await handleJoin(interaction, client);
      }
    } catch (e) {
      console.error('[Robrun] ❌ interaction failed:', e);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: '❌ حدث خطأ أثناء العملية.', flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    void handleRobrunVoiceState(client, oldState, newState);
  });

  if (client.isReady()) {
    startRobrunScheduler(client);
  } else {
    client.once(Events.ClientReady, () => startRobrunScheduler(client));
  }

  console.log('[Blade X] ✅ Robrun Manager interactions registered');
}

export { JOIN_CUSTOM_ID };
