import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, lstat, mkdir, realpath } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { join, relative, resolve } from 'node:path';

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
  'du -sh': { file: 'du', args: ['-sh', '.'], timeout: 10000 },
  'free -h': { file: 'free', args: ['-h'], timeout: 5000 },
  'uname': { file: 'uname', args: ['-a'], timeout: 5000 },
  'date': { file: 'date', args: [], timeout: 5000 },
  'uptime': { file: 'uptime', args: [], timeout: 5000 },
  'whoami': { file: 'whoami', args: [], timeout: 5000 },
  'node --version': { file: 'node', args: ['--version'], timeout: 5000 },
  'npm --version': { file: 'npm', args: ['--version'], timeout: 10000 },
  'npm run': { file: 'npm', args: ['run'], timeout: 15000 },
  'npm install': {
    file: 'npm',
    args: ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false'],
    timeout: 300000
  },
  'npm run setup:python': { file: 'npm', args: ['run', 'setup:python'], timeout: 600000 },
  'npm run check': { file: 'npm', args: ['run', 'check'], timeout: 90000 },
  'npm run check:python': { file: 'npm', args: ['run', 'check:python'], timeout: 120000 },
  'npm run check:python-deps': { file: 'npm', args: ['run', 'check:python-deps'], timeout: 30000 },
  'npm test': { file: 'npm', args: ['test'], timeout: 120000 },
  'npm run check:all': { file: 'npm', args: ['run', 'check:all'], timeout: 180000 },
  'npm ls --depth=0': { file: 'npm', args: ['ls', '--depth=0'], timeout: 30000 },
  'npm cache verify': { file: 'npm', args: ['cache', 'verify'], timeout: 60000 },
  'pip install --upgrade instagrapi': {
    file: 'npm',
    args: ['run', 'setup:python'],
    timeout: 600000
  },
  'python -m pip install --upgrade instagrapi': {
    file: 'npm',
    args: ['run', 'setup:python'],
    timeout: 600000
  },
  'python --version': { file: 'python3', args: ['--version'], timeout: 10000 },
  'git status': { file: 'git', args: ['status', '--short', '--branch'], timeout: 10000 },
  'git log': { file: 'git', args: ['log', '-5', '--oneline'], timeout: 10000 },
  'git diff --stat': { file: 'git', args: ['diff', '--stat'], timeout: 10000 },
  'git diff --check': { file: 'git', args: ['diff', '--check'], timeout: 10000 },
  'git fetch origin': { file: 'git', args: ['fetch', 'origin'], timeout: 90000 },
  'git pull': { file: 'git', args: ['pull', '--ff-only', 'origin', 'main'], timeout: 90000 }
});

const PIP_READ_COMMANDS = Object.freeze({
  'pip --version': ['--version'],
  'pip list': ['list'],
  'pip show instagrapi': ['show', 'instagrapi'],
  'pip check': ['check']
});

function getMkdirPath(command) {
  if (!command.startsWith('mkdir')) return null;
  const match = /^mkdir -p ([A-Za-z0-9._/-]+)$/.exec(command);
  if (!match) throw new Error('Gunakan: mkdir -p <path-relatif-di-dalam-project>.');
  const segments = match[1].split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error('Path mkdir tidak valid. Path absolut dan traversal ../ ditolak.');
  }
  return match[1];
}

async function createProjectDirectory(relativePath) {
  const root = await realpath(process.cwd());
  const segments = relativePath.split('/');
  let current = root;

  for (const segment of segments) {
    current = join(current, segment);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) {
        throw new Error('mkdir menolak symbolic link di dalam path project.');
      }
      if (!info.isDirectory()) {
        throw new Error('Path sudah ada tetapi bukan direktori: ' + relativePath);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await mkdir(current, { mode: 0o700 });
    }
  }

  const resolved = await realpath(current);
  const relativePathCheck = relative(root, resolved);
  if (relativePathCheck === '..' || relativePathCheck.startsWith('../') || resolve(root, relativePathCheck) !== resolved) {
    throw new Error('Path mkdir keluar dari direktori project.');
  }
  return relativePathCheck || '.';
}

function isAllowlistedCommand(command) {
  if (command === 'help' || Object.hasOwn(CLI_COMMANDS, command) ||
      Object.hasOwn(PIP_READ_COMMANDS, command)) return true;
  return /^mkdir -p [A-Za-z0-9._/-]+$/.test(command);
}

export function getOwnerCliHelp() {
  return [
    'OWNER EXEC — perintah CLI yang diizinkan',
    '$ help',
    '$ pwd',
    '$ ls',
    '$ df',
    '$ du -sh',
    '$ free -h',
    '$ uname',
    '$ date',
    '$ uptime',
    '$ whoami',
    '$ node --version',
    '$ npm --version',
    '$ npm run',
    '$ npm install',
    '$ npm run setup:python',
    '$ npm run check',
    '$ npm run check:python',
    '$ npm run check:python-deps',
    '$ npm test',
    '$ npm run check:all',
    '$ npm ls --depth=0',
    '$ npm cache verify',
    '$ pip --version',
    '$ pip list',
    '$ pip show instagrapi',
    '$ pip check',
    '$ pip install --upgrade instagrapi',
    '$ python --version',
    '$ git status',
    '$ git log',
    '$ git diff --stat',
    '$ git diff --check',
    '$ git fetch origin',
    '$ git pull',
    '$ mkdir -p <path-relatif-di-dalam-project>',
    '',
    'Multi-command: kirim beberapa baris dalam satu pesan; tiap baris dijalankan berurutan (maksimal 8). Prefix $ boleh ditulis pada setiap baris.',
    'Semua baris dalam batch harus merupakan perintah allowlist; output terminal atau teks biasa akan menolak seluruh batch sebelum eksekusi.',
    'pip install --upgrade instagrapi menjalankan npm run setup:python agar paket dipasang ke .venv sesuai requirements.txt dan konfigurasi Termux.',
    'pip list/show/check hanya membaca environment .venv. Jalankan instalasi project terlebih dahulu bila .venv belum tersedia.',
    'npm install memakai --ignore-scripts. mkdir hanya membuat direktori di dalam project.',
    'Semua perintah dijalankan tanpa shell, dengan executable dan argumen tetap. Perintah di luar daftar ditolak.'
  ].join('\n');
}

async function runOwnerCliSingle(commandText) {
  const command = String(commandText || '').trim();
  if (!command || command === 'help') return getOwnerCliHelp();
  if (command.includes('\n') || command.includes('\r') || command.length > 100) {
    throw new Error('Masukkan satu perintah CLI yang diizinkan.');
  }

  const mkdirPath = getMkdirPath(command);
  if (mkdirPath !== null) {
    const created = await createProjectDirectory(mkdirPath);
    return '$ ' + command + '\nexit: 0\nDirectory ready: ' + created;
  }

  let spec = CLI_COMMANDS[command];
  if (!spec && Object.hasOwn(PIP_READ_COMMANDS, command)) {
    const python = resolve(process.cwd(), '.venv', 'bin', 'python');
    try {
      await access(python, fsConstants.X_OK);
    } catch {
      throw new Error('Environment .venv belum tersedia. Jalankan: $ pip install --upgrade instagrapi');
    }
    spec = { file: python, args: ['-m', 'pip', ...PIP_READ_COMMANDS[command]], timeout: 30000 };
  }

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


/**
 * Accept multiple allowlisted commands in one WhatsApp message.
 * Each line is still validated independently and executed sequentially.
 */
export async function runOwnerCli(commandText) {
  const input = String(commandText || '').trim();
  if (!input) return getOwnerCliHelp();

  const commands = input
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => line.replace(/^\$\s*/, '').trim());

  if (commands.length > 8) {
    throw new Error('Maksimal 8 perintah dalam satu pesan. Pisahkan menjadi beberapa pesan.');
  }
  const invalidIndex = commands.findIndex(command => !isAllowlistedCommand(command));
  if (invalidIndex !== -1) {
    throw new Error(
      'Batch ditolak: baris ' + (invalidIndex + 1) +
      ' bukan perintah allowlist. Output terminal tidak boleh ditempel sebagai input CLI.'
    );
  }
  if (commands.length === 1) return runOwnerCliSingle(commands[0]);

  const results = [];
  for (const command of commands) {
    if (!command) continue;
    try {
      results.push(await runOwnerCliSingle(command));
    } catch (error) {
      results.push('$ ' + command + '\nexit: rejected\n' + error.message);
    }
  }

  return results.join('\n\n');
}
