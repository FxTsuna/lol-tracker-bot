import {
  Client,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import {
  handlePlayers,
  handleRegister,
  handleSetChannel,
  handleUnregister,
  type CommandDeps,
} from './commands.js';

export function buildCommands() {
  // Guild-only: in a DM the ManageGuild gate does not apply, so /setchannel
  // could silently redirect every result into someone's DMs.
  return [
    new SlashCommandBuilder()
      .setName('register')
      .setDescription("S'enregistrer dans le pool de tracking avec son Riot ID")
      .setContexts(InteractionContextType.Guild)
      .addStringOption((option) =>
        option.setName('riot_id').setDescription('Ton Riot ID au format Pseudo#TAG (ex: Faker#KR1)').setRequired(true),
      ),
    new SlashCommandBuilder()
      .setName('unregister')
      .setDescription('Se retirer du pool de tracking')
      .setContexts(InteractionContextType.Guild),
    new SlashCommandBuilder()
      .setName('players')
      .setDescription('Lister les joueurs du pool')
      .setContexts(InteractionContextType.Guild),
    new SlashCommandBuilder()
      .setName('setchannel')
      .setDescription('Poster les résultats des 5-stacks dans ce salon')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .setContexts(InteractionContextType.Guild),
  ].map((command) => command.toJSON());
}

async function dispatch(deps: CommandDeps, interaction: ChatInputCommandInteraction): Promise<string> {
  switch (interaction.commandName) {
    case 'register':
      return handleRegister(deps, interaction.user.id, interaction.options.getString('riot_id', true));
    case 'unregister':
      return handleUnregister(deps, interaction.user.id);
    case 'players':
      return handlePlayers(deps);
    case 'setchannel':
      return handleSetChannel(deps, interaction.channelId);
    default:
      return `Commande inconnue : ${interaction.commandName}`;
  }
}

export function createBot(options: { token: string; guildId: string | null }, deps: CommandDeps): Client {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  // Unhandled 'error' events crash the process; discord.js reconnects on its
  // own, so logging is the whole job.
  client.on(Events.Error, (error) => console.error('discord client error', error));
  client.on(Events.ShardError, (error) => console.error('discord shard error', error));

  client.once(Events.ClientReady, (readyClient) => {
    void (async () => {
      const rest = new REST().setToken(options.token);
      const body = buildCommands();
      const appId = readyClient.application.id;
      if (options.guildId) {
        await rest.put(Routes.applicationGuildCommands(appId, options.guildId), { body });
      } else {
        await rest.put(Routes.applicationCommands(appId), { body });
      }
      console.info(`Discord bot connected as ${readyClient.user.tag}`);
    })().catch((error) => console.error('slash command registration failed', error));
  });

  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    void (async () => {
      // /register calls the throttled Riot queue and can exceed Discord's 3 s
      // initial-reply window — always defer.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const content = await dispatch(deps, interaction);
      await interaction.editReply({ content, allowedMentions: { parse: [] } });
    })().catch(async (error) => {
      console.error(`command /${interaction.commandName} failed`, error);
      const content = '❌ Une erreur est survenue. Réessaie plus tard.';
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content, allowedMentions: { parse: [] } });
        } else {
          await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        }
      } catch {
        // interaction expired — nothing else to do
      }
    });
  });

  return client;
}
