// ============================================================
// Blade X — Robrun Manager · Info / Help / Clan interactions
// ============================================================
import {
  ActionRowBuilder,
  AttachmentBuilder,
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
import { getActiveRobrunSession, getRobrunParticipant, getRobrunSettings, listRobrunParticipants } from './database.js';
import { hexToInt, type RobrunHelpTypeConfig } from './features.js';
import { resolveEmoji } from './panel.js';
import {
  createClanRequest,
  createHelpRequest,
  getClanRequest,
  getInfoImage,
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

function formatHelpFooter(template: string, ms: number): string {
  const date = new Date(ms);
  const dateText = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const timeText = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  return String(template || '')
    .replace(/\{date\}/g, dateText)
    .replace(/\{time\}/g, timeText)
    .replace(/\{timestamp\}/g, String(Math.floor(ms / 1000)));
}

function imageGallery(url: string): MediaGalleryBuilder | null {
  if (!url || !/^(https?:\/\/|attachment:\/\/)/i.test(url)) return null;
  try {
    return new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(url).setDescription('ROB RUN'),
    );
  } catch {
    return null;
  }
}

async function replyEphemeral(
  interaction: Interaction,
  container: ContainerBuilder,
  files: AttachmentBuilder[] = [],
): Promise<void> {
  const payload: any = { components: [container], flags: V2 | EPHEMERAL };
  if (files.length > 0) payload.files = files;
  if (interaction.isRepliable()) {
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
    else await interaction.reply(payload);
  }
}

function imageExtensionForMime(mime: string | null): string {
  switch ((mime ?? '').toLowerCase()) {
    case 'image/jpeg': return 'jpg';
    case 'image/webp': return 'webp';
    case 'image/gif': return 'gif';
    default: return 'png';
  }
}

// ============================================================
// Info gallery
// ============================================================
async function buildInfoContainer(
  client: Client,
  features: Awaited<ReturnType<typeof getRobrunFeatures>>,
  userId: string,
  index: number,
): Promise<{ container: ContainerBuilder; files: AttachmentBuilder[] }> {
  const pages = features.info.pages.slice(0, 10);
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, pages.length - 1));
  const page = pages[safeIndex];
  const container = new ContainerBuilder().setAccentColor(hexToInt(features.info.accentColor));
  const files: AttachmentBuilder[] = [];
  if (!page) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent('لا توجد صفحات Info.'));
    return { container, files };
  }
  let galleryUrl = page.imageUrl;
  const uploaded = await getInfoImage(page.id).catch(() => ({ data: null, mime: null }));
  if (uploaded.data && uploaded.data.length > 0) {
    const name = `info-${page.id}.${imageExtensionForMime(uploaded.mime)}`;
    files.push(new AttachmentBuilder(uploaded.data, { name }));
    galleryUrl = `attachment://${name}`;
  }
  const heading = [resolveEmoji(client, page.emoji), page.title].filter(Boolean).join(' ');
  if (heading) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${heading}`.slice(0, 4000)));
  if (page.description) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(page.description.slice(0, 3900)));
  }
  // Title and text first, image underneath.
  const gallery = imageGallery(galleryUrl);
  if (gallery) container.addMediaGalleryComponents(gallery);
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`-# ${safeIndex + 1} / ${pages.length}`),
  );

  const prev = new ButtonBuilder()
    .setCustomId(`robrun:info:${userId}:${safeIndex}:prev`)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(safeIndex <= 0);
  const next = new ButtonBuilder()
    .setCustomId(`robrun:info:${userId}:${safeIndex}:next`)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(safeIndex >= pages.length - 1);
  const prevEmoji = resolveEmoji(client, features.info.prevEmoji);
  const nextEmoji = resolveEmoji(client, features.info.nextEmoji);
  if (prevEmoji) { try { prev.setEmoji(prevEmoji); } catch { /* ignore */ } }
  if (nextEmoji) { try { next.setEmoji(nextEmoji); } catch { /* ignore */ } }
  if (!prevEmoji) prev.setLabel('‹');
  if (!nextEmoji) next.setLabel('›');
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(prev, next));
  return { container, files };
}

async function handleInfo(interaction: ButtonInteraction, client: Client): Promise<void> {
  const features = await getRobrunFeatures();
  if (!features.info.enabled) {
    await replyEphemeral(interaction, errorContainer('Info is disabled.'));
    return;
  }
  const view = await buildInfoContainer(client, features, interaction.user.id, 0);
  await replyEphemeral(interaction, view.container, view.files);
}

async function handleInfoNav(
  interaction: ButtonInteraction,
  client: Client,
  userId: string,
  index: number,
  direction: 'prev' | 'next',
): Promise<void> {
  if (interaction.user.id !== userId) {
    await interaction.reply({ content: '❌ هذا العرض ليس لك.', flags: EPHEMERAL });
    return;
  }
  const features = await getRobrunFeatures();
  const target = direction === 'prev' ? index - 1 : index + 1;
  const view = await buildInfoContainer(client, features, userId, target);
  await interaction.update({
    components: [view.container],
    files: view.files,
    attachments: [],
  });
}

// ============================================================
// Emergency Help
// ============================================================
/** Help is restricted to registered players of the active session. */
async function getPlayerSession(userId: string) {
  const session = await getActiveRobrunSession();
  if (!session || session.expires_at <= Date.now()) return null;
  const participant = await getRobrunParticipant(session.id, userId);
  return participant ? session : null;
}

async function handleHelpButton(interaction: ButtonInteraction): Promise<void> {
  const features = await getRobrunFeatures();
  if (!features.help.enabled) {
    await replyEphemeral(interaction, errorContainer('Emergency Help is disabled.'));
    return;
  }
  const session = await getPlayerSession(interaction.user.id);
  if (!session) {
    await replyEphemeral(interaction, errorContainer(features.help.playerOnlyText));
    return;
  }
  const types = features.help.types;
  const menu = new StringSelectMenuBuilder()
    .setCustomId('robrun:help:select')
    .setPlaceholder(features.help.selectPlaceholder.slice(0, 150))
    .addOptions(
      (Object.entries(types) as Array<[string, RobrunHelpTypeConfig]>).map(([key, t]) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(t.label.slice(0, 100))
          .setValue(key)
          .setDescription(t.text.slice(0, 100))
          .setEmoji(resolveEmoji(interaction.client as Client, t.emoji) || '❔'),
      ),
    );
  const title = [features.help.titleEmoji, features.help.title].filter(Boolean).join(' ');
  const container = new ContainerBuilder()
    .setAccentColor(hexToInt(features.help.accentColor))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      [`## ${title}`.slice(0, 4000), features.help.description].filter(Boolean).join('\n').slice(0, 3900),
    ))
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
  if (!(await getPlayerSession(interaction.user.id))) {
    await interaction.reply({ content: features.help.playerOnlyText, flags: EPHEMERAL });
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
  const session = await getPlayerSession(interaction.user.id);
  if (!session) {
    await interaction.editReply({ content: features.help.playerOnlyText });
    return;
  }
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

  const details = interaction.fields.getTextInputValue('details')?.trim() || null;
  const request = await createHelpRequest({
    sessionId: session.id,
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

  const participantIds = features.help.mentionPlayers && session
    ? (await listRobrunParticipants(session.id)).slice(0, 80).map((p) => p.user_id)
    : [];
  // A configured role replaces individual mentions completely.
  const mentionParts: string[] = features.help.mentionRoleId
    ? [`<@&${features.help.mentionRoleId}>`]
    : [`<@${interaction.user.id}>`, ...participantIds.map((id) => `<@${id}>`)];
  const uniqueMentionParts = [...new Set(mentionParts)];

  const container = new ContainerBuilder().setAccentColor(hexToInt(features.help.accentColor));
  const title = [features.help.titleEmoji, features.help.title].filter(Boolean).join(' ');
  const meta = [
    `## ${title}`.slice(0, 4000),
    `**${features.help.typeLabel}:** ${[resolveEmoji(client, typeConfig.emoji), typeConfig.label].filter(Boolean).join(' ')}`,
    `**${features.help.fromLabel}:** ${interaction.user.username}`,
  ].join('\n');
  const avatar = interaction.user.displayAvatarURL({ size: 128, extension: 'png' });
  try {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(meta))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatar).setDescription('requester')),
    );
  } catch {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(meta));
  }

  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    `**${features.help.detailsHeading}:**\n${(details || typeConfig.text).split('\n').map((line) => `> ${line}`).join('\n')}`.slice(0, 3900),
  ));
  const gallery = imageGallery(features.help.imageUrl);
  if (gallery) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    container.addMediaGalleryComponents(gallery);
  }
  const footer = formatHelpFooter(features.help.footerText, now);
  if (footer) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`.slice(0, 4000)));
  }

  const components: any[] = [
    new TextDisplayBuilder().setContent(uniqueMentionParts.join(' ').slice(0, 3900)),
    container,
  ];
  const allowedMentions = features.help.mentionRoleId
    ? { parse: [] as string[], roles: [features.help.mentionRoleId], users: [] as string[] }
    // Discord rejects duplicate ids ("SET_TYPE_ALREADY_CONTAINS_VALUE").
    : { parse: [] as string[], roles: [] as string[], users: [...new Set([interaction.user.id, ...participantIds])] };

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

  let dmResult = '';
  if (features.clan.notifyDm) {
    const vars = { game_player_id: request.game_player_id };
    const apply = (value: string) => String(value || '').replace(/\{game_player_id\}/g, vars.game_player_id);
    try {
      const user = await client.users.fetch(request.discord_id);
      const dm = new ContainerBuilder().setAccentColor(hexToInt(features.clan.dmAccentColor));
      const dmEmoji = resolveEmoji(client, features.clan.dmEmoji);
      const dmTitle = [dmEmoji, apply(features.clan.dmTitle)].filter(Boolean).join(' ');
      dm.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`## ${dmTitle}`.slice(0, 4000)),
        new TextDisplayBuilder().setContent(apply(features.clan.dmText).slice(0, 3900)),
        new TextDisplayBuilder().setContent(apply(features.clan.dmConfirmText).slice(0, 3900)),
        new TextDisplayBuilder().setContent(
          `**${features.clan.dmPlayerIdText}:** \`${request.game_player_id}\``.slice(0, 3900),
        ),
      );
      const gallery = imageGallery(features.clan.dmImageUrl);
      if (gallery) dm.addMediaGalleryComponents(gallery);
      if (features.clan.dmFooter) {
        dm.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
        dm.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${features.clan.dmFooter}`.slice(0, 4000)));
      }
      await user.send({ components: [dm], flags: MessageFlags.IsComponentsV2 });
      dmResult = features.clan.dmSuccessText;
    } catch {
      dmResult = features.clan.dmFailureText;
    }
  }

  await interaction.editReply({
    content: ['✅ تم تسجيل الدعوة.', dmResult].filter(Boolean).join(' '),
  });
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
    if (id.startsWith('robrun:info:')) {
      const [, , userId, rawIndex, direction] = id.split(':');
      if (direction === 'prev' || direction === 'next') {
        await handleInfoNav(interaction, client, userId, Number(rawIndex), direction);
        return true;
      }
    }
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
