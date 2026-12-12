// ============================================================
// Blade X — Robrun Manager · Info / Help / Clan interactions
// ============================================================
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  ModalBuilder,
  SectionBuilder,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThumbnailBuilder,
  type ButtonInteraction,
  type Client,
  type GuildMember,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { config } from '../config.js';
import { getActiveRobrunSession, getRobrunSettings, listRobrunParticipants } from './database.js';
import { hexToInt, type RobrunHelpTypeConfig } from './features.js';
import {
  createClanRequest,
  createHelpRequest,
  getClanRequest,
  getLastHelpRequest,
  getRobrunFeatures,
  markClanRequestInvited,
  updateClanRequestMessage,
  updateHelpRequestMessage,
} from './featuresDatabase.js';

const V2 = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;

function getGuild(client: Client) {
  return client.guilds.cache.get(config.guildId);
}

async function resolveTextChannel(client: Client, channelId: string | null | undefined) {
  if (!channelId) return null;
  const guild = getGuild(client);
  if (!guild) return null;
  const cached = guild.channels.cache.get(channelId);
  const channel = cached ?? await guild.channels.fetch(channelId).catch(() => null);
  return channel && channel.isTextBased() ? channel : null;
}

function errorContainer(text: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(0xed4245)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

function imageGallery(url: string): MediaGalleryBuilder | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    return new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(url).setDescription('ROB RUN'),
    );
  } catch {
    return null;
  }
}

async function replyEphemeral(interaction: Interaction, container: ContainerBuilder): Promise<void> {
  const payload = { components: [container], flags: V2 | EPHEMERAL };
  if (interaction.isRepliable()) {
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload as any);
    else await interaction.reply(payload as any);
  }
}

// ============================================================
// Info
// ============================================================
async function handleInfo(interaction: ButtonInteraction, client: Client): Promise<void> {
  const features = await getRobrunFeatures();
  if (!features.info.enabled) {
    await replyEphemeral(interaction, errorContainer('Info is disabled.'));
    return;
  }
  const container = new ContainerBuilder().setAccentColor(hexToInt(features.info.accentColor));
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${features.info.emoji ? `${features.info.emoji} ` : ''}${features.info.title}`),
  );
  if (features.info.text) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(features.info.text.slice(0, 3900)));
  }
  const gallery = imageGallery(features.info.imageUrl);
  if (gallery) container.addMediaGalleryComponents(gallery);
  await replyEphemeral(interaction, container);
}

// ============================================================
// Emergency Help
// ============================================================
async function handleHelpButton(interaction: ButtonInteraction): Promise<void> {
  const features = await getRobrunFeatures();
  if (!features.help.enabled) {
    await replyEphemeral(interaction, errorContainer('Emergency Help is disabled.'));
    return;
  }
  const session = await getActiveRobrunSession();
  if (!session) {
    await replyEphemeral(interaction, errorContainer('No active ROB RUN session.'));
    return;
  }
  const types = features.help.types;
  const menu = new StringSelectMenuBuilder()
    .setCustomId('robrun:help:select')
    .setPlaceholder('اختر نوع المساعدة...')
    .addOptions(
      (Object.entries(types) as Array<[string, RobrunHelpTypeConfig]>).map(([key, t]) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(t.label.slice(0, 100))
          .setValue(key)
          .setDescription(t.text.slice(0, 100))
          .setEmoji(t.emoji || '❔'),
      ),
    );
  const container = new ContainerBuilder()
    .setAccentColor(hexToInt(features.help.accentColor))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('## 🚨 Emergency Help\nاختر نوع الطلب ثم أضف تفاصيل إن أردت.'))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
  await replyEphemeral(interaction, container);
}

async function handleHelpSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  const features = await getRobrunFeatures();
  const type = interaction.values[0];
  if (!(type in features.help.types)) {
    await interaction.reply({ content: '❌ نوع غير معروف.', flags: EPHEMERAL });
    return;
  }
  const modal = new ModalBuilder()
    .setCustomId(`robrun:help:modal:${type}`)
    .setTitle(features.help.types[type as keyof typeof features.help.types].label.slice(0, 45));
  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('details')
        .setLabel(features.help.detailsLabel.slice(0, 45))
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(1000),
    ),
  );
  await interaction.showModal(modal);
}

async function handleHelpModal(interaction: ModalSubmitInteraction, client: Client): Promise<void> {
  const type = interaction.customId.split(':')[3] ?? '';
  const features = await getRobrunFeatures();
  const typeConfig = features.help.types[type as keyof typeof features.help.types];
  if (!typeConfig) {
    await interaction.reply({ content: '❌ نوع غير معروف.', flags: EPHEMERAL });
    return;
  }

  await interaction.deferReply({ flags: EPHEMERAL });
  const now = Date.now();
  if (features.help.cooldownSeconds > 0) {
    const last = await getLastHelpRequest(config.guildId, interaction.user.id);
    const waitMs = features.help.cooldownSeconds * 1000 - (now - (last?.created_at ?? 0));
    if (last && waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      await interaction.editReply({
        content: features.help.cooldownText.replace('{seconds}', String(seconds)),
      });
      return;
    }
  }

  const session = await getActiveRobrunSession();
  const details = interaction.fields.getTextInputValue('details')?.trim() || null;
  const request = await createHelpRequest({
    sessionId: session?.id ?? null,
    userId: interaction.user.id,
    username: interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ size: 128, extension: 'png' }),
    type,
    details,
  });

  const settings = await getRobrunSettings();
  const channelId = features.help.channelId || session?.panel_channel_id || settings.channel_id;
  const channel = await resolveTextChannel(client, channelId);
  if (!channel) {
    await interaction.editReply({ content: features.help.failureText });
    return;
  }

  const mentionParts: string[] = [];
  if (features.help.mentionRoleId) mentionParts.push(`<@&${features.help.mentionRoleId}>`);
  else if (features.help.mentionPlayers && session) {
    const participants = await listRobrunParticipants(session.id);
    mentionParts.push(...participants.slice(0, 80).map((p) => `<@${p.user_id}>`));
  }

  const container = new ContainerBuilder().setAccentColor(hexToInt(features.help.accentColor));
  const line = [
    `## ${typeConfig.emoji ? `${typeConfig.emoji} ` : ''}Emergency Help`,
    `**Type:** ${typeConfig.label}`,
    `**From:** ${interaction.user.username} (\`${interaction.user.id}\`)`,
    details ? `**Details:** ${details}` : '',
    `**Time:** <t:${Math.floor(now / 1000)}:f>`,
  ].filter(Boolean).join('\n');
  const avatar = interaction.user.displayAvatarURL({ size: 128, extension: 'png' });
  try {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(line))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatar).setDescription('requester')),
    );
  } catch {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${typeConfig.text}`));
  const gallery = imageGallery(features.help.imageUrl);
  if (gallery) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    container.addMediaGalleryComponents(gallery);
  }

  const components: any[] = [container];
  if (mentionParts.length > 0) {
    components.unshift(new TextDisplayBuilder().setContent(mentionParts.join(' ').slice(0, 3900)));
  }
  const allowedMentions = {
    parse: [] as string[],
    roles: features.help.mentionRoleId ? [features.help.mentionRoleId] : [],
    users: !features.help.mentionRoleId && features.help.mentionPlayers && session
      ? (await listRobrunParticipants(session.id)).slice(0, 80).map((p) => p.user_id)
      : [],
  };

  try {
    const sent = await (channel as any).send({
      components,
      flags: V2,
      allowedMentions,
    });
    await updateHelpRequestMessage(request.id, channel.id, sent.id);
    await interaction.editReply({ content: features.help.successText });
  } catch (e) {
    console.error('[Robrun] ❌ help alert:', e);
    await interaction.editReply({ content: features.help.failureText });
  }
}

// ============================================================
// Clan invite request
// ============================================================
async function handleClanButton(interaction: ButtonInteraction): Promise<void> {
  const features = await getRobrunFeatures();
  if (!features.clan.enabled) {
    await replyEphemeral(interaction, errorContainer('Clan invites are disabled.'));
    return;
  }
  const modal = new ModalBuilder().setCustomId('robrun:clan:modal').setTitle(features.clan.title.slice(0, 45));
  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId('player_id')
        .setLabel(features.clan.playerIdLabel.slice(0, 45))
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMinLength(2)
        .setMaxLength(64),
    ),
  );
  await interaction.showModal(modal);
}

async function handleClanModal(interaction: ModalSubmitInteraction, client: Client): Promise<void> {
  const features = await getRobrunFeatures();
  const raw = interaction.fields.getTextInputValue('player_id').trim();
  if (!/^[A-Za-z0-9_.-]{2,64}$/.test(raw)) {
    await interaction.reply({ content: features.clan.invalidText, flags: EPHEMERAL });
    return;
  }

  const member = interaction.member as GuildMember | null;
  const session = await getActiveRobrunSession();
  await interaction.deferReply({ flags: EPHEMERAL });
  const created = await createClanRequest({
    sessionId: session?.id ?? null,
    discordId: interaction.user.id,
    username: interaction.user.username,
    displayName: member?.displayName ?? interaction.user.username,
    avatarUrl: interaction.user.displayAvatarURL({ size: 128, extension: 'png' }),
    gamePlayerId: raw,
  });
  if (created.duplicate || !created.request) {
    await interaction.editReply({ content: features.clan.alreadyText });
    return;
  }

  const settings = await getRobrunSettings();
  const channelId = features.clan.channelId || session?.panel_channel_id || settings.channel_id;
  const channel = await resolveTextChannel(client, channelId);
  if (!channel) {
    await interaction.editReply({ content: '❌ قناة طلبات الكلان غير متاحة.' });
    return;
  }

  const req = created.request;
  const container = new ContainerBuilder().setAccentColor(hexToInt(features.clan.accentColor));
  const line = [
    `## 📨 ${features.clan.title}`,
    `**Player:** ${req.display_name || req.username || req.discord_id}`,
    `**Discord ID:** \`${req.discord_id}\``,
    `**Game Player ID:** \`${req.game_player_id}\``,
    `**Time:** <t:${Math.floor(req.created_at / 1000)}:f>`,
    `**Status:** Pending`,
  ].join('\n');
  if (req.avatar_url) {
    try {
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(line))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(req.avatar_url).setDescription('member')),
      );
    } catch {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
    }
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(line));
  }
  const gallery = imageGallery(features.clan.imageUrl);
  if (gallery) container.addMediaGalleryComponents(gallery);
  const confirm = new ButtonBuilder()
    .setCustomId(`robrun:clan:confirm:${req.id}`)
    .setLabel(features.clan.confirmLabel.slice(0, 80))
    .setStyle(ButtonStyle.Success);
  if (features.clan.confirmEmoji) {
    try { confirm.setEmoji(features.clan.confirmEmoji); } catch { /* ignore */ }
  }
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(confirm));

  try {
    const sent = await (channel as any).send({ components: [container], flags: V2 });
    await updateClanRequestMessage(req.id, channel.id, sent.id);
    await interaction.editReply({ content: features.clan.successText });
  } catch (e) {
    console.error('[Robrun] ❌ clan request message:', e);
    await interaction.editReply({ content: '❌ تعذّر إرسال طلب الكلان.' });
  }
}

function canReviewClan(member: GuildMember | null, adminRoleIds: string[]): boolean {
  if (!member) return false;
  if (member.permissions.has('Administrator') || member.permissions.has('ManageGuild')) return true;
  return adminRoleIds.some((id) => member.roles.cache.has(id));
}

async function handleClanConfirm(interaction: ButtonInteraction, client: Client, requestId: number): Promise<void> {
  const features = await getRobrunFeatures();
  const member = interaction.member as GuildMember | null;
  if (!canReviewClan(member, features.clan.adminRoleIds)) {
    await interaction.reply({ content: '❌ ليس لديك صلاحية تأكيد دعوة الكلان.', flags: EPHEMERAL });
    return;
  }

  await interaction.deferReply({ flags: EPHEMERAL });
  const request = await getClanRequest(requestId);
  if (!request) {
    await interaction.editReply({ content: '❌ الطلب غير موجود.' });
    return;
  }
  const updated = await markClanRequestInvited(requestId, `${interaction.user.username} (${interaction.user.id})`);
  if (!updated) {
    await interaction.editReply({ content: '⚠️ هذا الطلب تمت معالجته مسبقًا.' });
    return;
  }

  try {
    const channel = await resolveTextChannel(client, request.channel_id);
    const message = request.message_id && channel
      ? await (channel as any).messages.fetch(request.message_id).catch(() => null)
      : null;
    if (message) {
      const container = new ContainerBuilder()
        .setAccentColor(0x57f287)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(
          `## ✅ ${features.clan.title}\n**Game Player ID:** \`${request.game_player_id}\`\n**Status:** Invited\n**Reviewed by:** ${interaction.user.username} (<t:${Math.floor(Date.now() / 1000)}:f>)`,
        ));
      const disabled = new ButtonBuilder()
        .setCustomId(`robrun:clan:done:${requestId}`)
        .setLabel(features.clan.confirmLabel.slice(0, 80))
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true);
      container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(disabled));
      await message.edit({ components: [container], flags: MessageFlags.IsComponentsV2 }).catch(() => undefined);
    }
  } catch (e) {
    console.error('[Robrun] ⚠️ clan message update:', e);
  }

  if (features.clan.notifyDm) {
    try {
      const user = await client.users.fetch(request.discord_id);
      await user.send(`✅ تمت معالجة طلب دعوة الكلان الخاص بك. Game Player ID: \`${request.game_player_id}\``);
    } catch {
      /* DMs may be closed */
    }
  }

  await interaction.editReply({ content: '✅ تم تسجيل الدعوة وإبلاغ العضو.' });
}

// ============================================================
// Router
// ============================================================
export async function handleRobrunFeatureInteraction(
  interaction: Interaction,
  client: Client,
): Promise<boolean> {
  const id = (interaction as any).customId as string | undefined;
  if (!id || !id.startsWith('robrun:')) return false;

  if (interaction.isButton()) {
    if (id === 'robrun:info') { await handleInfo(interaction, client); return true; }
    if (id === 'robrun:help') { await handleHelpButton(interaction); return true; }
    if (id === 'robrun:clan') { await handleClanButton(interaction); return true; }
    if (id.startsWith('robrun:clan:confirm:')) {
      await handleClanConfirm(interaction, client, Number(id.split(':')[3]));
      return true;
    }
    return false;
  }
  if (interaction.isStringSelectMenu() && id === 'robrun:help:select') {
    await handleHelpSelect(interaction);
    return true;
  }
  if (interaction.isModalSubmit()) {
    if (id.startsWith('robrun:help:modal:')) { await handleHelpModal(interaction, client); return true; }
    if (id === 'robrun:clan:modal') { await handleClanModal(interaction, client); return true; }
  }
  return false;
}
