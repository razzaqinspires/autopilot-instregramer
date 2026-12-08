export default {
  name: 'general',
  commands: ['ping'],
  ownerOnly: true,
  async execute({ reply }) {
    await reply('Autopilot online.');
  }
};
