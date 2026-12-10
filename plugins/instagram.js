import { getInstagramStatus, getInstagramProfile, instagramConfigured } from '../src/lib/instagram.js';
import { publishFromMessage } from '../src/handlers/message.js';
import { syncAutopilotInstagramIdentity } from '../src/lib/autopilot.js';

const number = value => new Intl.NumberFormat('id-ID').format(Number(value || 0));
const profileCard = profile => {
  const username = String(profile.username || 'unknown').replace(/^@/, '');
  const name = profile.full_name || username;
  const biography = String(profile.biography || '').trim();
  return [
    '╭━━━━━━━━━━━━━━━━━━━━╮',
    '       INSTAGRAM PROFILE',
    '╰━━━━━━━━━━━━━━━━━━━━╯',
    '',
    name,
    '@' + username,
    '',
    '┌ ACCOUNT OVERVIEW',
    '│ Login       : ' + (profile.authenticated ? 'VALID / AKTIF' : 'TIDAK TERVERIFIKASI'),
    '│ Sesi lokal  : ' + (profile.session_saved ? 'TERSIMPAN' : 'TIDAK TERSEDIA'),
    '│ Visibilitas : ' + (profile.is_private ? 'PRIVATE' : 'PUBLIC'),
    '│ Verifikasi  : ' + (profile.is_verified ? 'TERVERIFIKASI' : 'BELUM TERVERIFIKASI'),
    '└────────────────────',
    '',
    '┌ STATISTIK AKUN',
    '│ Pengikut    : ' + number(profile.follower_count),
    '│ Mengikuti   : ' + number(profile.following_count),
    '│ Postingan   : ' + number(profile.media_count),
    '└────────────────────',
    '',
    'User ID: ' + (profile.user_id || '-'),
    'Bio: ' + (biography || '(kosong)'),
    profile.external_url ? 'Link: ' + profile.external_url : '',
    'Profil: https://www.instagram.com/' + username + '/',
    profile.profile_pic_url ? 'Foto profil: ' + profile.profile_pic_url : '',
    'Diperiksa: ' + (profile.checked_at || '-'),
    'Client: instagrapi ' + (profile.instagrapi_version || 'unknown') + ' / App ' + (profile.app_version || 'default')
  ].filter(Boolean).join('\n');
};

export default {
  name: 'instagram-publisher',
  commands: ['igstatus', 'iglogin', 'igprofile', 'profile', 'igpost', 'igreel'],
  ownerOnly: true,
  async execute(context) {
    const { command, rawArgs, reply } = context;
    if (command === 'igprofile' || command === 'profile') {
      if (!instagramConfigured()) {
        await reply('Login Instagram belum dikonfigurasi. Isi IG_USERNAME dan IG_PASSWORD di .env pada server.');
        return;
      }
      await reply('Memuat profil Instagram dan memeriksa status autentikasi...');
      const profile = await getInstagramProfile();
      await syncAutopilotInstagramIdentity({ username: profile.username, userId: profile.user_id });
      await reply(profileCard(profile));
      return;
    }
    if (command === 'igstatus' || command === 'iglogin') {
      if (!instagramConfigured()) {
        await reply('Login Instagram belum dikonfigurasi. Isi IG_USERNAME dan IG_PASSWORD di .env pada server.');
        return;
      }
      await reply('Memvalidasi login Instagram dan memulihkan sesi tersimpan...');
      const status = await getInstagramStatus();
      const autopilot = await syncAutopilotInstagramIdentity({ username: status.username, userId: status.user_id });
      await reply([
        'Login Instagram berhasil.',
        'Username: @' + status.username,
        'User ID: ' + status.user_id,
        'Pengikut: ' + number(status.follower_count),
        'Mengikuti: ' + number(status.following_count),
        'Postingan: ' + number(status.media_count),
        'Privasi: ' + (status.is_private ? 'Private' : 'Public'),
        'Verifikasi: ' + (status.is_verified ? 'Terverifikasi' : 'Tidak'),
        'Sesi lokal: ' + (status.session_saved ? 'tersimpan' : 'tidak tersedia'),
        'instagrapi: ' + (status.instagrapi_version || 'unknown'),
        'App profile: ' + (status.app_version || 'default'),
        'Autopilot watermark: @' + autopilot.watermarkUsername,
        'Font: ' + (autopilot.fontFile || 'fallback FFmpeg Sans')
      ].join('\n'));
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
