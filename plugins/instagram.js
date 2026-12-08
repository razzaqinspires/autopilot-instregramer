import { instagramConfigured } from '../src/lib/instagram.js';
import { publishFromMessage } from '../src/handlers/message.js';

export default {
  name: 'instagram-publisher',
  commands: ['igstatus', 'igpost', 'igreel'],
  ownerOnly: true,
  async execute(context) {
    const { command, rawArgs, reply } = context;
    if (command === 'igstatus') {
      await reply(instagramConfigured()
        ? 'Instagram Graph API: kredensial terdeteksi. Cloudinary diverifikasi saat unggah pertama.'
        : 'Instagram Graph API belum dikonfigurasi. Isi IG_USER_ID dan IG_ACCESS_TOKEN di .env.');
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
