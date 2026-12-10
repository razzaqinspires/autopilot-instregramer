import { isOwnerSelfChat } from '../src/lib/owner.js';
import {
  evaluateOwnerExpression,
  runOwnerCli,
  getOwnerCliHelp
} from '../src/lib/owner-console.js';
import { logger } from '../src/lib/logger.js';

const EVAL_HELP = [
  'OWNER EVAL — evaluator ekspresi terbatas',
  '=> 1 + 2 * 3',
  '=> sqrt(144) + pow(2, 8)',
  '=> upper("autopilot")',
  '=> len("hello")',
  '',
  'Fungsi: abs, ceil, cos, exp, floor, log, log10, max, min, pow, round, sign, sin, sqrt, tan, trunc, len, upper, lower.',
  'Ini bukan JavaScript runtime: akses process, filesystem, network, import, dan pemanggilan fungsi arbitrary tidak tersedia.'
].join('\n');

function assertOwnerBotContext({ isOwner, isBot, isGroup, message, jid, sock, config }) {
  if (isOwner !== true || isBot !== true || message?.key?.fromMe !== true) {
    throw new Error('Operator hanya tersedia untuk owner yang menjalankan bot sendiri.');
  }
  if (isGroup || !jid || jid.endsWith('@g.us')) {
    throw new Error('Operator hanya dapat digunakan di chat Pesan ke diri sendiri.');
  }
  if (!isOwnerSelfChat({ sock, jid, ownerNumber: config.pairingNumber })) {
    throw new Error('Tujuan pesan bukan chat akun bot yang terverifikasi.');
  }
}

export default {
  name: 'owner-operator-console',
  commands: ['owner-eval', 'owner-exec'],
  ownerOnly: true,
  async execute(context) {
    assertOwnerBotContext(context);
    const { command, rawArgs, reply } = context;

    if (command === 'owner-eval') {
      if (!rawArgs || rawArgs.toLowerCase() === 'help') {
        await reply(EVAL_HELP);
        return;
      }
      const result = evaluateOwnerExpression(rawArgs);
      const rendered = typeof result === 'string' ? JSON.stringify(result) : String(result);
      logger.info({ operator: 'eval', resultType: typeof result }, 'Owner operator executed');
      await reply('=> ' + rendered);
      return;
    }

    if (!rawArgs || rawArgs.toLowerCase() === 'help') {
      await reply(getOwnerCliHelp());
      return;
    }
    const output = await runOwnerCli(rawArgs);
    logger.info({ operator: 'exec', command: rawArgs }, 'Owner operator executed');
    const boxedOutput = [
      '┌─ AUTOPILOT EXEC RESULT',
      '```text',
      output,
      '```',
      '└─ END AUTOPILOT EXEC RESULT'
    ].join('\\n');
    await reply(boxedOutput);
  }
};
