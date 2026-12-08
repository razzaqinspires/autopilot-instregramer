export default {
  name: 'help',
  commands: ['help', 'menu'],
  ownerOnly: true,
  async execute({ reply, config }) {
    await reply([
      `*${config.botName} — Instagram Uploader*`,
      '',
      `${config.prefixes.join(' ')}help — daftar perintah`,
      `${config.prefixes[0]}igstatus — status konfigurasi Instagram`,
      `${config.prefixes[0]}igpost <caption> — kirim gambar + caption untuk feed`,
      `${config.prefixes[0]}igreel <caption> — kirim video + caption untuk Reel`,
      `${config.prefixes[0]}ping — cek bot`,
      '',
      'Kirim media bersama perintah, atau balas media dengan perintah.',
      'Akses dibatasi untuk nomor pemilik.'
    ].join('\n'));
  }
};
