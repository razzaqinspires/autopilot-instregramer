export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: true,
  async execute({ reply, config }) {
    await reply([
      `*${config.botName} — Instagram Uploader*`,
      '',
      `${config.prefixes[0]}help — daftar perintah`,
      `${config.prefixes[0]}igstatus — validasi login dan sesi Instagram`,
      `${config.prefixes[0]}iglogin — login/reuse sesi Instagram`,
      `${config.prefixes[0]}igpost <caption> — kirim gambar untuk feed`,
      `${config.prefixes[0]}igreel <caption> — kirim MP4 untuk Reel`,
      `${config.prefixes[0]}ping — cek bot`,
      '',
      'Lampirkan media bersama perintah atau balas pesan media.',
      'Akses hanya untuk nomor pemilik.'
    ].join('\n'));
  }
};
