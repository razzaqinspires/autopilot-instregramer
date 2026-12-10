export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: true,
  async execute({ reply, config }) {
    const prefix = config.prefixes[0];
    await reply([
      `*${config.botName} — Instagram Uploader*`,
      '',
      prefix + 'help — daftar perintah',
      prefix + 'selfaccess status — status akses diri sendiri',
      prefix + 'selfaccess on — aktifkan akses diri sendiri',
      prefix + 'selfaccess off — nonaktifkan akses diri sendiri',
      prefix + 'igstatus — validasi login, sesi, dan statistik akun',
      prefix + 'igprofile — kartu profil, follower, following, dan status akun',
      prefix + 'iglogin — login/reuse sesi Instagram',
      prefix + 'igpost <caption> — kirim gambar untuk feed',
      prefix + 'igreel <caption> — kirim MP4 untuk Reel',
      prefix + 'ping — cek bot',
      '',
      'Default self-access: ENABLED.',
      'Perubahan self-access disimpan pada data/configuration.json.',
      'Kirim command dari chat Pesan ke diri sendiri. Kontrol self-access hanya untuk owner.'
    ].join('\n'));
  }
};
