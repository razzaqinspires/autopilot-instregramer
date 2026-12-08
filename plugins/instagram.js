import { getInstagramStatus, instagramConfigured } from '../src/lib/instagram.js';
import { publishFromMessage } from '../src/handlers/message.js';

export default {
  name: 'instagram-publisher',
  commands: ['igstatus', 'iglogin', 'igpost', 'igreel'],
  ownerOnly: true,
  async execute(context) {
    const { command, rawArgs, reply } = context;
    if (command === 'igstatus' || command === 'iglogin') {
      if (!instagramConfigured()) {
        await reply('Login Instagram belum dikonfigurasi. Isi IG_USERNAME dan IG_PASSWORD di .env pada server.');
        return;
      }
      await reply('Memvalidasi login Instagram dan memulihkan sesi tersimpan...');
      const status = await getInstagramStatus();
      await reply(`Login Instagram berhasil.\nUsername: @${status.username}\nUser ID: ${status.user_id}\nSesi lokal: tersimpan.`);
      return;
    }
    if (!rawArgs) {
      await reply(`Caption wajib diisi.\nContoh: ${context.config.prefixes[0]}${command} Caption postingan #hashtag`);
      return;
    }
    await publishFromMessage({
      ...context,
      caption: rawArgs,
      type: command === 'igreel' ? 'reel' : 'image'
    });
  }
};
