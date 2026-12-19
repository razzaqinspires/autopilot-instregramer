import {
  getInstagramStatus,
  getInstagramProfile,
  loginInstagram,
  getInstagramProviderStatus,
  resetInstagramAuthBlock,
  resolveInstagramPublishUncertain,
  instagramConfigured,
  instagramCredentialsConfigured
} from '../src/lib/instagram.js';
import { publishFromMessage } from '../src/handlers/message.js';
import { syncAutopilotInstagramIdentity } from '../src/lib/autopilot.js';
import { downloadInstagramReel } from '../src/lib/instagram-reel-downloader.js';
import { sendWhatsAppMessage } from '../src/lib/whatsapp-send.js';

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
    '│ Validasi    : ' + (profile.session_validation || 'unknown'),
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
    'Provider: ' + (profile.provider || 'instagrapi') + ' / ' + (profile.provider_version || profile.instagrapi_version || 'unknown') + ' / App ' + (profile.app_version || 'default')
  ].filter(Boolean).join('\n');
};

async function sendProfile(context, { force = false, heading = 'Profil Instagram' } = {}) {
  const profile = await getInstagramProfile({ force });
  const autopilot = await syncAutopilotInstagramIdentity({
    username: profile.username,
    userId: profile.user_id
  });
  await context.reply(
    heading + '\n' + profileCard(profile) +
    '\n\nAutopilot watermark: @' + (autopilot.watermarkUsername || '-') +
    '\nFont: ' + (autopilot.fontFile || 'fallback FFmpeg Sans')
  );
}

export default {
  name: 'instagram-publisher',
  menuSection: 'INSTAGRAM ACCOUNT & PUBLISHING',
  commandDescriptions: {
    igstatus: 'validasi sesi tersimpan',
    iglogin: 'satu percobaan login eksplisit',
    igprofile: 'kartu profil dan statistik akun',
    profile: 'alias kartu profil Instagram',
    igpost: 'unggah gambar ke Feed',
    igreel: 'unggah video MP4 ke Reels',
    igdownload: 'unduh Reel publik secara lokal dan kirim ke WhatsApp',
    igproviders: 'status provider autentikasi',
    igauthreset: 'reset blok autentikasi dengan konfirmasi',
    igpublishresolve: 'rekonsiliasi status publikasi'
  },
  commands: ['igstatus', 'iglogin', 'igprofile', 'profile', 'igpost', 'igreel', 'igdownload', 'igproviders', 'igauthreset', 'igpublishresolve'],
  ownerOnly: true,
  commandPolicies: {
    igstatus: { access: 'owner', scope: ['private'] },
    iglogin: { access: 'owner', scope: ['private'] },
    igprofile: { access: 'owner', scope: ['private'] },
    profile: { access: 'owner', scope: ['private'] },
    igpost: { access: 'owner', scope: ['private'] },
    igreel: { access: 'owner', scope: ['private'] },
    igdownload: { access: 'public', scope: ['private', 'group'] },
    igproviders: { access: 'owner', scope: ['private'] },
    igauthreset: { access: 'owner', scope: ['private'] },
    igpublishresolve: { access: 'owner', scope: ['private'] }
  },
  commandWorkloads: {
    igstatus: 'network',
    iglogin: 'network',
    igprofile: 'network',
    profile: 'network',
    igpost: 'media-network',
    igreel: 'media-network',
    igdownload: 'network',
    igproviders: 'light',
    igauthreset: 'light',
    igpublishresolve: 'network'
  },
  async execute(context) {
    const { command, rawArgs, reply } = context;

    if (command === 'igproviders') {
      const state = await getInstagramProviderStatus();
      const providerLines = Object.entries(state.providers).map(([name, provider]) =>
        name + ': failures=' + provider.failures +
        ', cooldown=' + provider.cooldownSeconds + 's' +
        ', lastError=' + (provider.lastErrorCode || '-')
      );
      await reply([
        'INSTAGRAM PROVIDER STATUS',
        'Last successful: ' + (state.lastSuccessfulProvider || 'none'),
        'Rate-limit pause: ' + state.rateLimitCooldownSeconds + 's',
        'Auth block: ' + (state.blocked ? state.blocked.code + ' / manual review required' : 'none'),
        'Publish block: ' + (state.publishBlocked ? 'uncertain result / manual reconciliation required' : 'none'),
        ...providerLines
      ].join('\\n'));
      return;
    }

    if (command === 'igauthreset') {
      await resetInstagramAuthBlock(String(rawArgs || '').trim());
      await reply('Authentication block cleared. Pastikan pemeriksaan akun di aplikasi Instagram resmi sudah selesai sebelum mencoba login lagi.');
      return;
    }

    if (command === 'igpublishresolve') {
      await resolveInstagramPublishUncertain(String(rawArgs || '').trim());
      await reply('Publish uncertainty cleared. Periksa kembali bahwa postingan sebelumnya tidak terunggah sebelum menjalankan upload baru.');
      return;
    }

    if (command === 'profile' || command === 'igprofile') {
      if (!instagramConfigured()) {
        await reply('Login Instagram belum dikonfigurasi. Isi IG_USERNAME dan IG_PASSWORD di .env pada server.');
        return;
      }
      await reply('Memeriksa sesi Instagram tersimpan. Tidak ada password login yang dikirim untuk pemeriksaan profil...');
      await sendProfile(context, { heading: 'STATUS SESI INSTAGRAM' });
      return;
    }

    if (command === 'igstatus') {
      if (!instagramConfigured()) {
        await reply('Login Instagram belum dikonfigurasi. Isi IG_USERNAME dan IG_PASSWORD di .env pada server.');
        return;
      }
      await reply('Memvalidasi sesi lokal Instagram tanpa memulai password login...');
      const status = await getInstagramStatus();
      const autopilot = await syncAutopilotInstagramIdentity({
        username: status.username,
        userId: status.user_id
      });
      await reply([
        'Instagram session: VALID',
        'Username: @' + status.username,
        'User ID: ' + status.user_id,
        'Pengikut: ' + number(status.follower_count),
        'Mengikuti: ' + number(status.following_count),
        'Postingan: ' + number(status.media_count),
        'Privasi: ' + (status.is_private ? 'Private' : 'Public'),
        'Verifikasi: ' + (status.is_verified ? 'Terverifikasi' : 'Tidak'),
        'Sesi lokal: ' + (status.session_saved ? 'tersimpan' : 'tidak tersedia'),
        'Validasi: ' + (status.session_validation || 'sessionid'),
        'Provider: ' + (status.provider || 'instagrapi') + ' / ' + (status.provider_version || status.instagrapi_version || 'unknown'),
        'App profile: ' + (status.app_version || 'default'),
        'Autopilot watermark: @' + (autopilot.watermarkUsername || '-')
      ].join('\n'));
      return;
    }

    if (command === 'iglogin') {
      if (!instagramCredentialsConfigured()) {
        await reply('Password login bot tidak dikonfigurasi. Lakukan autentikasi melalui Nexora CLI; Autopilot akan memakai sesi bersama dari IG_SESSION_FILE.');
        return;
      }
      await reply('Memulai satu percobaan autentikasi password Instagram. Jangan kirim .iglogin berulang kali...');
      const result = await loginInstagram();
      const autopilot = await syncAutopilotInstagramIdentity({
        username: result.username,
        userId: result.user_id
      });
      await reply([
        'Login Instagram berhasil.',
        'Username: @' + result.username,
        'User ID: ' + result.user_id,
        'Pengikut: ' + number(result.follower_count),
        'Mengikuti: ' + number(result.following_count),
        'Postingan: ' + number(result.media_count),
        'Status sesi: tersimpan dan tervalidasi',
        'Provider: ' + (result.provider || 'instagrapi') + ' / ' + (result.provider_version || result.instagrapi_version || 'unknown'),
        'App profile: ' + (result.app_version || 'default'),
        'Autopilot watermark: @' + (autopilot.watermarkUsername || '-')
      ].join('\n'));
      return;
    }

    if (command === 'igdownload') {
      if (!rawArgs) {
        await reply('Sertakan URL Reel Instagram. Contoh: .igdownload https://www.instagram.com/reel/SHORTCODE/');
        return;
      }
      // Do not announce progress until local dependency and download validation
      // have succeeded; this avoids a misleading "started" message on failure.
      const downloaded = await downloadInstagramReel(rawArgs);
      await sendWhatsAppMessage(context.sock, context.jid, {
        video: downloaded.buffer,
        mimetype: downloaded.mimeType,
        caption: [
          'Instagram Reel berhasil diunduh secara lokal.',
          'Nama file: ' + downloaded.fileName,
          'Ukuran: ' + number(downloaded.bytes) + ' bytes.',
          'Publikasi ke Instagram tidak dilakukan.'
        ].join('\n')
      }, { quoted: context.message });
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
