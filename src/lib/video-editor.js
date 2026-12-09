import { spawn } from 'node:child_process';
import { access, mkdir } from 'node:fs/promises';
import path from 'node:path';

function escapeFilterText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;')
    .replace(/%/g, '\\%');
}

async function fileExists(file) {
  try { await access(file); return true; } catch { return false; }
}

export async function renderWatermarkedVideo({ inputPath, outputPath, username, fontFile = '' }) {
  if (!inputPath || !outputPath) throw new Error('Input and output video paths are required.');
  const mark = String(username || '').replace(/^@/, '').trim();
  if (!mark) throw new Error('Set AUTOPILOT_WATERMARK_USERNAME before enabling video watermarking.');

  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath];
  const font = fontFile && await fileExists(fontFile)
    ? `fontfile='${escapeFilterText(fontFile)}':`
    : "font='Sans':";
  const text = escapeFilterText('@' + mark);
  const filter = [
    'drawtext=' + font + `text='${text}'`,
    "fontcolor=white@0.50",
    "fontsize='max(14,min(w,h)*0.032)'",
    'x=w*0.04',
    'y=h-text_h-h*0.045',
    'box=1',
    'boxcolor=black@0.16',
    "boxborderw='max(4,min(w,h)*0.012)'"
  ].join(':');

  await mkdir(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  args.push(
    '-vf', filter,
    '-map', '0:v:0',
    '-map', '0:a?',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    '-metadata:s:v:0', 'rotate=0',
    outputPath
  );

  await new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_BIN || 'ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2500); });
    child.once('error', error => reject(new Error('Cannot start FFmpeg. Install it with pkg install ffmpeg. ' + error.message)));
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error('FFmpeg watermark render failed (exit ' + code + '): ' + stderr));
    });
  });
  return outputPath;
}
