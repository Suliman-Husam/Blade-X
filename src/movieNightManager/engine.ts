// ============================================================
// Blade X — Movie Night Manager · Interaction engine
// ============================================================
import { Client, Events, Interaction, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getText } from '../textRegistry.js';
import { getMoviePoll, getDueMoviePolls } from './database.js';
import { closeMoviePoll, resumeMoviePolls, handlePollVote } from './poll.js';
import { handleSuggestButton, handleSuggestionModal, handleForumSuggestButton } from './suggestions.js';
import { getMovieManagerConfig } from './config.js';

function parseId(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

let sweepTimer: NodeJS.Timeout | null = null;

function startDuePollSweep(client: Client): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    void (async () => {
      try {
        const due = await getDueMoviePolls();
        if (!getMovieManagerConfig().poll.autoClose) return;
        for (const poll of due) {
          if (poll.is_test) continue;
          await closeMoviePoll(client, poll.id).catch((e) => console.error('[Blade X][movie-manager] sweep close:', e));
        }
      } catch (e) {
        console.error('[Blade X][movie-manager] sweep failed:', e);
      }
    })();
  }, 60_000);
  sweepTimer.unref?.();
}

export function registerMovieNightManager(client: Client): void {
  client.on(Events.InteractionCreate, async (interaction: Interaction) => {
    try {
      if (interaction.isButton()) {
        const id = interaction.customId;
        if (id.startsWith('mvm:suggest:')) {
          await handleSuggestButton(interaction, parseId(id.split(':')[2]));
          return;
        }
        if (id.startsWith('mvm:forum:suggest:')) {
          await handleForumSuggestButton(interaction, parseId(id.split(':')[3]));
          return;
        }
        if (id.startsWith('mvm:sug:')) {
          // Legacy suggestion cards (pre-forum) keep their buttons working.
          await interaction.reply({ content: getText('movie_night.suggest.admin_moved', {}, 'ℹ️ تُدار الاقتراحات الآن من Dashboard → Movie Night Manager.'), flags: MessageFlags.Ephemeral });
          return;
        }
        if (id.startsWith('mvm:vote:')) {
          const parts = id.split(':');
          await handlePollVote(interaction, parseId(parts[2]), parseId(parts[3]));
          return;
        }
        if (id.startsWith('mvm:roulette:run:')) {
          const pollId = parseId(id.split(':')[3]);
          const perms = interaction.memberPermissions;
          if (!perms || !(perms.has(PermissionFlagsBits.Administrator) || perms.has(PermissionFlagsBits.ManageGuild))) {
            await interaction.reply({ content: getText('movie_night.suggest.admin_no_permission', {}, '❌ للإدارة فقط.'), flags: MessageFlags.Ephemeral });
            return;
          }
          const poll = await getMoviePoll(pollId);
          if (!poll) {
            await interaction.reply({ content: getText('movie_night.poll.error_not_found', {}, '❌ التصويت غير موجود.'), flags: MessageFlags.Ephemeral });
            return;
          }
          await interaction.reply({ content: getText('movie_night.roulette.starting', {}, '🎡 جارٍ تشغيل عجلة الحظ...'), flags: MessageFlags.Ephemeral });
          void closeMoviePoll(client, pollId, { forceRoulette: true }).catch((e) => console.error('[Blade X][movie-manager] manual roulette:', e));
          return;
        }
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith('mvm:forum:modal:')) {
        await handleSuggestionModal(interaction, parseId(interaction.customId.split(':')[3]));
        return;
      }
    } catch (e) {
      console.error('[Blade X][movie-manager] ❌ interaction error:', e);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: getText('movie_night.error.generic', {}, '❌ حدث خطأ.'), flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
  });

  client.once(Events.ClientReady, () => {
    void resumeMoviePolls(client);
    startDuePollSweep(client);
  });

  console.log('[Blade X] ✅ Movie Night Manager registered');
}
