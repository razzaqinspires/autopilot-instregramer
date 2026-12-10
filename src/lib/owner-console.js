import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const MAX_EXPRESSION_LENGTH = 512;
const MAX_TOKENS = 128;
const MAX_OUTPUT_LENGTH = 6000;

const FUNCTIONS = Object.freeze({
  abs: Math.abs,
  ceil: Math.ceil,
  cos: Math.cos,
  exp: Math.exp,
  floor: Math.floor,
  log: Math.log,
  log10: Math.log10,
  max: Math.max,
  min: Math.min,
  pow: Math.pow,
  round: Math.round,
  sign: Math.sign,
  sin: Math.sin,
  sqrt: Math.sqrt,
  tan: Math.tan,
  trunc: Math.trunc,
  len: value => {
    if (typeof value !== 'string') throw new TypeError('len() hanya menerima string.');
    return value.length;
  },
  upper: value => {
    if (typeof value !== 'string') throw new TypeError('upper() hanya menerima string.');
    return value.toUpperCase();
  },
  lower: value => {
    if (typeof value !== 'string') throw new TypeError('lower() hanya menerima string.');
    return value.toLowerCase();
  }
});

const PRECEDENCE = Object.freeze({ '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '**': 3 });
const TOKEN_PATTERN = /\s*(?:(\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)|("(?:\\.|[^"\\])*")|([A-Za-z_][A-Za-z0-9_]*)|(\*\*|[()+\-*/%,]))/y;

function tokenize(source) {
  const tokens = [];
  let position = 0;
  while (position < source.length) {
    TOKEN_PATTERN.lastIndex = position;
    const match = TOKEN_PATTERN.exec(source);
    if (!match) throw new Error('Karakter atau sintaks tidak didukung pada posisi ' + position + '.');
    position = TOKEN_PATTERN.lastIndex;
    if (match[1] !== undefined) tokens.push({ type: 'number', value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ type: 'string', value: JSON.parse(match[2]) });
    else if (match[3] !== undefined) tokens.push({ type: 'identifier', value: match[3].toLowerCase() });
    else tokens.push({ type: 'operator', value: match[4] });
    if (tokens.length > MAX_TOKENS) throw new Error('Ekspresi terlalu kompleks.');
  }
  tokens.push({ type: 'eof', value: null });
  return tokens;
}

function applyBinary(operator, left, right) {
  if (operator === '+' && (typeof left === 'string' || typeof right === 'string')) {
    const result = String(left) + String(right);
    if (result.length > 2000) throw new Error('Hasil teks terlalu panjang.');
    return result;
  }
  if (typeof left !== 'number' || typeof right !== 'number') {
    throw new TypeError('Operator matematika hanya menerima angka.');
  }
  const operations = {
    '+': () => left + right,
    '-': () => left - right,
    '*': () => left * right,
    '/': () => {
      if (right === 0) throw new Error('Pembagian dengan nol tidak diizinkan.');
      return left / right;
    },
    '%': () => {
      if (right === 0) throw new Error('Modulo dengan nol tidak diizinkan.');
      return left % right;
    },
    '**': () => left ** right
  };
  const result = operations[operator]();
  if (!Number.isFinite(result)) throw new Error('Hasil angka tidak finite atau di luar rentang.');
  return result;
}

export function evaluateOwnerExpression(source) {
  const input = String(source || '').trim();
  if (!input || input.length > MAX_EXPRESSION_LENGTH) {
    throw new Error('Ekspresi kosong atau melebihi ' + MAX_EXPRESSION_LENGTH + ' karakter.');
  }

  const tokens = tokenize(input);
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = () => tokens[cursor++];
  const expect = value => {
    const token = take();
    if (token.value !== value) throw new Error('Diharapkan token ' + value + '.');
  };

  function parsePrimary() {
    const token = take();
    if (token.type === 'number' || token.type === 'string') return token.value;
    if (token.type === 'operator' && (token.value === '+' || token.value === '-')) {
      const value = parseExpression(3);
      if (typeof value !== 'number') throw new TypeError('Unary +/- hanya menerima angka.');
      return token.value === '-' ? -value : value;
    }
    if (token.type === 'operator' && token.value === '(') {
      const value = parseExpression(0);
      expect(')');
      return value;
    }
    if (token.type === 'identifier') {
      const constants = { pi: Math.PI, e: Math.E, true: true, false: false, null: null };
      if (Object.hasOwn(constants, token.value)) return constants[token.value];
      if (peek().value !== '(') throw new Error('Nama tidak dikenali: ' + token.value);
      take();
      const args = [];
      if (peek().value !== ')') {
        do {
          args.push(parseExpression(0));
          if (peek().value !== ',') break;
          take();
        } while (true);
      }
      expect(')');
      if (!Object.hasOwn(FUNCTIONS, token.value)) throw new Error('Fungsi tidak diizinkan: ' + token.value);
      const fn = FUNCTIONS[token.value];
      if (args.some(value => typeof value === 'number' && !Number.isFinite(value))) {
        throw new Error('Argumen angka harus finite.');
      }
      const result = fn(...args);
      if (typeof result === 'number' && !Number.isFinite(result)) throw new Error('Hasil fungsi tidak finite.');
      if (typeof result === 'string' && result.length > 2000) throw new Error('Hasil teks terlalu panjang.');
      return result;
    }
    throw new Error('Ekspresi tidak lengkap atau token tidak valid.');
  }

  function parseExpression(minPrecedence) {
    let left = parsePrimary();
    while (peek().type === 'operator' && Object.hasOwn(PRECEDENCE, peek().value)) {
      const operator = peek().value;
      const precedence = PRECEDENCE[operator];
      if (precedence < minPrecedence) break;
      take();
      const right = parseExpression(precedence + (operator === '**' ? 0 : 1));
      left = applyBinary(operator, left, right);
    }
    return left;
  }

  const result = parseExpression(0);
  if (peek().type !== 'eof') throw new Error('Ada token tambahan setelah ekspresi selesai.');
  return result;
}

const CLI_COMMANDS = Object.freeze({
  'pwd': { file: 'pwd', args: [], timeout: 5000 },
  'ls': { file: 'ls', args: ['-la'], timeout: 5000 },
  'df': { file: 'df', args: ['-h'], timeout: 10000 },
  'uname': { file: 'uname', args: ['-a'], timeout: 5000 },
  'date': { file: 'date', args: [], timeout: 5000 },
  'uptime': { file: 'uptime', args: [], timeout: 5000 },
  'whoami': { file: 'whoami', args: [], timeout: 5000 },
  'node --version': { file: 'node', args: ['--version'], timeout: 5000 },
  'npm --version': { file: 'npm', args: ['--version'], timeout: 10000 },
  'python --version': { file: 'python3', args: ['--version'], timeout: 10000 },
  'git status': { file: 'git', args: ['status', '--short', '--branch'], timeout: 10000 },
  'git log': { file: 'git', args: ['log', '-5', '--oneline'], timeout: 10000 },
  'git pull': { file: 'git', args: ['pull', '--ff-only', 'origin', 'main'], timeout: 90000 },
  'npm test': { file: 'npm', args: ['test'], timeout: 90000 },
  'npm run check:all': { file: 'npm', args: ['run', 'check:all'], timeout: 120000 }
});

export function getOwnerCliHelp() {
  return [
    'OWNER EXEC — perintah CLI yang diizinkan',
    '$ help',
    '$ pwd',
    '$ ls',
    '$ df',
    '$ uname',
    '$ date',
    '$ uptime',
    '$ whoami',
    '$ node --version',
    '$ npm --version',
    '$ python --version',
    '$ git status',
    '$ git log',
    '$ git pull',
    '$ npm test',
    '$ npm run check:all',
    '',
    'Perintah berjalan tanpa shell, hanya di direktori project. Perintah di luar daftar ditolak.'
  ].join('\n');
}

export async function runOwnerCli(commandText) {
  const command = String(commandText || '').trim();
  if (!command || command === 'help') return getOwnerCliHelp();
  if (command.includes('\n') || command.includes('\r') || command.length > 100) {
    throw new Error('Masukkan satu perintah CLI yang diizinkan.');
  }
  const spec = CLI_COMMANDS[command];
  if (!spec) throw new Error('Perintah tidak ada di allowlist. Kirim $ help untuk daftar.');
  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: process.env.HOME || '',
    PREFIX: process.env.PREFIX || '',
    TMPDIR: process.env.TMPDIR || '',
    LANG: process.env.LANG || 'C',
    CI: '1'
  };
  try {
    const result = await execFileAsync(spec.file, spec.args, {
      cwd: process.cwd(),
      env,
      timeout: spec.timeout,
      maxBuffer: MAX_OUTPUT_LENGTH,
      encoding: 'utf8',
      windowsHide: true,
      shell: false
    });
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim() || '(tidak ada output)';
    return '$ ' + command + '\nexit: 0\n' + output.slice(0, MAX_OUTPUT_LENGTH);
  } catch (error) {
    const output = [error.stdout, error.stderr, error.killed ? 'Proses dihentikan: timeout.' : error.message]
      .filter(Boolean).join('\n').trim();
    return '$ ' + command + '\nexit: ' + (Number.isInteger(error.code) ? error.code : 'error') + '\n' +
      output.slice(0, MAX_OUTPUT_LENGTH);
  }
}

