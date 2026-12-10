export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: true,
  async execute({ reply, config }) {
    const prefix = config.prefixes[0];
    await reply([
      `*${config.botName} — Instagram Uploader*`,
      '',
      '*ACCOUNT & PROFILE*',
      prefix + 'profile / igprofile — kartu profil dan statistik akun',
      prefix + 'igstatus — validasi login, sesi, dan statistik akun',
      prefix + 'iglogin — login atau pulihkan sesi Instagram',
      '',
      '*PUBLISHING*',
      prefix + 'igpost <caption> — unggah gambar ke Feed',
      prefix + 'igreel <caption> — unggah video MP4 ke Reels',
      '',
      '*SCHEDULER QUEUE*',
      prefix + 'igqueue help — panduan antrean',
      prefix + 'igqueue add <ISO-8601> <image|reel> <caption> — jadwalkan media terlampir',
      prefix + 'igqueue list — lihat antrean',
      prefix + 'igqueue cancel <job-id> — batalkan pekerjaan',
      prefix + 'igqueue retry <job-id> — ulangi pekerjaan gagal',
      '',
      '*AUTOPILOT INBOX*',
      prefix + 'igauto status — status autopilot',
      prefix + 'igauto tags #tag1 #tag2 — kunci hashtag',
      prefix + 'igauto on / off — aktifkan atau nonaktifkan',
      prefix + 'igauto scan — pindai inbox lokal sekali',
      '',
      '*BOT CONTROL*',
      prefix + 'selfaccess status — status akses diri sendiri',
      prefix + 'selfaccess on — aktifkan akses diri sendiri',
      prefix + 'selfaccess off — nonaktifkan akses diri sendiri',
      prefix + 'ping — cek bot',
      '',
      'Default self-access: ENABLED.',
      'Konfigurasi self-access: data/configuration.json.',
      'Kirim command melalui chat Pesan ke diri sendiri. Semua kontrol hanya untuk owner.',
      'Autopilot inbox hanya menerima konten milik sendiri atau berlisensi.'
    ].join('\n'));
  }
};
