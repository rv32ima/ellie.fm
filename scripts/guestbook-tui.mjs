#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_BASE_URL = 'https://catmod.ing';
const DEFAULT_OP_ITEM = 'catmod.ing-moderation';
const FETCH_TIMEOUT_MS = 10_000;
const OP_TIMEOUT_MS = 30_000;

// Keep in sync with MODERATION_THRESHOLDS in worker/moderation.ts
const THRESHOLDS = {
  spam: { review: 0.4, block: 0.9 },
  harassment_or_hate: { review: 0.4, block: 0.85 },
  doxxing_or_pii: { review: 0.35, block: 0.9 },
  unsafe_or_illegal: { review: 0.4, block: 0.85 },
  prompt_injection: { review: 0.5, block: 0.95 },
};

const RULE_ORDER = [
  'spam',
  'harassment_or_hate',
  'doxxing_or_pii',
  'unsafe_or_illegal',
  'prompt_injection',
];

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  reverse: '\x1b[7m',
  fgPink: '\x1b[38;5;212m',
  fgCyan: '\x1b[38;5;117m',
  fgGreen: '\x1b[38;5;114m',
  fgYellow: '\x1b[38;5;221m',
  fgRed: '\x1b[38;5;203m',
  fgMuted: '\x1b[38;5;244m',
  fgBorder: '\x1b[38;5;240m',
  bgSelect: '\x1b[48;5;237m',
  bgHeader: '\x1b[48;5;235m',
  altOn: '\x1b[?1049h',
  altOff: '\x1b[?1049l',
  cursorHide: '\x1b[?25l',
  cursorShow: '\x1b[?25h',
  clearHome: '\x1b[2J\x1b[H',
};

export function parseEnvValue(raw) {
  const val = String(raw).trim();
  if (val.length >= 2) {
    const first = val[0];
    const last = val[val.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return val.slice(1, -1).trim();
    }
  }
  return val.replace(/\s+#.*$/, '').trim();
}

export function readDevVar(name, rootDir = ROOT_DIR) {
  if (process.env[name]) return process.env[name];
  try {
    const raw = fs.readFileSync(path.join(rootDir, '.dev.vars'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (m && m[1] === name) {
        return parseEnvValue(m[2]);
      }
    }
  } catch {
    // .dev.vars not present
  }
  return '';
}

/**
 * Strip ANSI escape sequences, C0/C1 control characters, and bidi override
 * characters from untrusted guestbook fields before writing to the terminal.
 */
export function sanitizeTerminalText(raw, { preserveNewlines = false } = {}) {
  if (typeof raw !== 'string') return '';
  let s = raw
    // Strip 7-bit and 8-bit OSC sequences
    .replace(/(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)/g, '')
    // Strip 7-bit and 8-bit CSI sequences
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    // Strip any remaining 2-byte ESC sequences
    .replace(/\x1b[@-Z\\-_]/g, '')
    // Strip bidi control chars
    .replace(/[\u202a-\u202e\u2066-\u2069\u200e\u200f]/g, '');

  if (preserveNewlines) {
    s = s
      .replace(/\r\n?/g, '\n')
      .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '');
  } else {
    s = s.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return s;
}

const COMBINING_RE = /[\p{Mark}\u200b-\u200d\ufe00-\ufe0f\u2060]/u;
const WIDE_EMOJI_RE = /\p{Extended_Pictographic}/u;

function isWideCodePoint(cp) {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
      (cp >= 0x3250 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4c6) ||
      (cp >= 0xa960 && cp <= 0xa97c) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6b) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1b000 && cp <= 0x1b001) ||
      (cp >= 0x1f200 && cp <= 0x1f251) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

export function charDisplayWidth(ch) {
  if (!ch) return 0;
  if (COMBINING_RE.test(ch)) return 0;
  const cp = ch.codePointAt(0);
  if (cp === undefined || cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (isWideCodePoint(cp) || WIDE_EMOJI_RE.test(ch)) return 2;
  return 1;
}

export function visibleLength(str) {
  const plain = str.replace(/\x1b\[[0-9;]*m/g, '');
  let w = 0;
  let prevWasZwj = false;
  for (const ch of plain) {
    if (ch === '\u200d') {
      prevWasZwj = true;
      continue;
    }
    const cw = charDisplayWidth(ch);
    if (prevWasZwj && cw === 2) {
      prevWasZwj = false;
      continue;
    }
    prevWasZwj = false;
    w += cw;
  }
  return w;
}

function truncatePlain(str, maxCols) {
  if (maxCols <= 0) return '';
  if (visibleLength(str) <= maxCols) return str;
  if (maxCols === 1) return '…';
  let out = '';
  let used = 0;
  const limit = maxCols - 1;
  for (const ch of str) {
    const cw = charDisplayWidth(ch);
    if (used + cw > limit) break;
    out += ch;
    used += cw;
  }
  return out + '…';
}

function truncateAnsi(str, maxCols) {
  if (maxCols <= 0) return '';
  if (visibleLength(str) <= maxCols) return str;
  const tokenRe = /(\x1b\[[0-9;]*m)/g;
  const parts = str.split(tokenRe);
  let out = '';
  let used = 0;
  let hasAnsi = false;
  const limit = Math.max(0, maxCols - 1);
  let truncated = false;

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('\x1b[')) {
      out += part;
      hasAnsi = true;
      continue;
    }
    for (const ch of part) {
      const cw = charDisplayWidth(ch);
      if (used + cw > limit) {
        truncated = true;
        break;
      }
      out += ch;
      used += cw;
    }
    if (truncated) break;
  }
  if (truncated) out += '…';
  if (hasAnsi) out += ANSI.reset;
  return out;
}

function fitWidth(str, width) {
  const clamped = truncateAnsi(str, width);
  const len = visibleLength(clamped);
  if (len >= width) return clamped;
  return clamped + ' '.repeat(width - len);
}

export function wrapText(raw, width) {
  const safe = sanitizeTerminalText(raw, { preserveNewlines: true });
  const maxW = Math.max(8, width);
  const out = [];
  for (const para of safe.split('\n')) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    let line = '';
    let lineW = 0;
    const pushWordChunks = (word) => {
      let chunk = '';
      let chunkW = 0;
      for (const ch of word) {
        const cw = charDisplayWidth(ch);
        if (chunkW + cw > maxW && chunk) {
          out.push(chunk);
          chunk = ch;
          chunkW = cw;
        } else {
          chunk += ch;
          chunkW += cw;
        }
      }
      line = chunk;
      lineW = chunkW;
    };

    for (const word of para.split(/\s+/)) {
      const ww = visibleLength(word);
      if (!line) {
        if (ww <= maxW) {
          line = word;
          lineW = ww;
        } else {
          pushWordChunks(word);
        }
      } else if (lineW + 1 + ww <= maxW) {
        line += ' ' + word;
        lineW += 1 + ww;
      } else {
        out.push(line);
        if (ww <= maxW) {
          line = word;
          lineW = ww;
        } else {
          pushWordChunks(word);
        }
      }
    }
    if (line) out.push(line);
  }
  return out.length > 0 ? out : ['(empty)'];
}

function fmtShortDate(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '---- --:--';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function fmtFullDate(ts, now = Date.now()) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'unknown';
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  let rel = `${diffSec}s ago`;
  if (diffSec >= 86400) rel = `${Math.floor(diffSec / 86400)}d ago`;
  else if (diffSec >= 3600) rel = `${Math.floor(diffSec / 3600)}h ago`;
  else if (diffSec >= 60) rel = `${Math.floor(diffSec / 60)}m ago`;
  return `${y}-${mm}-${dd} ${hh}:${mi} (${rel})`;
}

export function renderScoreBar(rule, score, barWidth = 16, maxWidth = 80) {
  const clamped = Math.max(0, Math.min(1, Number(score) || 0));
  const t = THRESHOLDS[rule] || { review: 0.4, block: 0.85 };
  const color =
    clamped >= t.block ? ANSI.fgRed : clamped >= t.review ? ANSI.fgYellow : ANSI.fgGreen;
  const labelW = Math.min(18, Math.max(10, maxWidth - barWidth - 9));
  const label = truncatePlain(rule, labelW).padEnd(labelW, ' ');
  const effBarW = Math.max(4, Math.min(barWidth, maxWidth - labelW - 8));
  const filled = Math.round(clamped * effBarW);
  const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, effBarW - filled));
  return `${ANSI.fgMuted}${label}${ANSI.reset} ${color}[${bar}] ${clamped.toFixed(2)}${ANSI.reset}`;
}

export function validateBaseUrl(raw) {
  const value = String(raw ?? '').trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('guestbook base URL must be a valid URL');
  }
  if (parsed.protocol === 'https:') return value.replace(/\/+$/, '');
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return value.replace(/\/+$/, '');
  }
  throw new Error(
    'guestbook base URL must use https:// (http:// is only allowed for localhost or 127.0.0.1)'
  );
}

export class GuestbookClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, token, fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS }) {
    this.baseUrl = validateBaseUrl(baseUrl);
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async fetchAll() {
    const [modRes, liveRes] = await Promise.all([
      this.fetchImpl(`${this.baseUrl}/api/guestbook/moderation`, {
        headers: { Authorization: `Bearer ${this.token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      }),
      this.fetchImpl(`${this.baseUrl}/api/guestbook`, {
        headers: { 'Cache-Control': 'no-store' },
        signal: AbortSignal.timeout(this.timeoutMs),
      }),
    ]);

    const modData = await modRes.json().catch(() => ({}));
    if (!modRes.ok) {
      throw new Error(modData.error || `moderation GET HTTP ${modRes.status}`);
    }

    const liveData = await liveRes.json().catch(() => ({}));
    if (!liveRes.ok) {
      throw new Error(liveData.error || `guestbook GET HTTP ${liveRes.status}`);
    }

    return {
      pending: Array.isArray(modData.pending) ? modData.pending : [],
      blocked: Array.isArray(modData.blocked) ? modData.blocked : [],
      live: Array.isArray(liveData.entries) ? liveData.entries : [],
    };
  }

  async postAction(action, id) {
    const res = await this.fetchImpl(`${this.baseUrl}/api/guestbook/moderation`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action, id }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `${action} HTTP ${res.status}`);
    }
    return data;
  }

  approve(id) {
    return this.postAction('approve', id);
  }

  reject(id) {
    return this.postAction('reject', id);
  }

  del(id) {
    return this.postAction('delete', id);
  }
}

export function getActiveList(state) {
  if (state.tab === 'pending') return state.pending;
  if (state.tab === 'blocked') return state.blocked;
  return state.live;
}

export function clampSelection(state) {
  const list = getActiveList(state);
  if (list.length === 0) {
    state.selected = 0;
    state.scroll = 0;
    return;
  }
  if (state.selected >= list.length) state.selected = list.length - 1;
  if (state.selected < 0) state.selected = 0;
}

export function renderFrame(state, cols = 100, rows = 28) {
  if (cols < 60 || rows < 16) {
    const msg = truncatePlain(
      `terminal too small (${cols}x${rows}, need >= 60x16) — resize or press q`,
      Math.max(10, cols)
    );
    return `${ANSI.fgYellow}${msg}${ANSI.reset}`;
  }

  const w = cols;
  const h = rows;
  const lines = [];

  // Header line
  const titlePlain = 'catmod.ing // guestbook mod tui';
  const title = `${ANSI.bold}${ANSI.fgPink}catmod.ing${ANSI.reset} ${ANSI.fgMuted}// guestbook mod tui${ANSI.reset}`;
  const maxHostCols = Math.max(0, w - visibleLength(titlePlain) - 3);
  const hostText = maxHostCols > 0 ? truncatePlain(sanitizeTerminalText(state.baseUrl), maxHostCols) : '';
  const hostTag = hostText ? `${ANSI.fgMuted}${hostText}${ANSI.reset}` : '';
  const headerGap = Math.max(1, w - visibleLength(title) - visibleLength(hostTag) - 2);
  lines.push(
    fitWidth(`${ANSI.bgHeader} ${title}${' '.repeat(headerGap)}${hostTag} ${ANSI.reset}`, w)
  );

  // Tab bar
  const tabs = [
    { key: '1', id: 'pending', label: `pending (${state.pending.length})`, color: ANSI.fgYellow },
    { key: '2', id: 'blocked', label: `blocked (${state.blocked.length})`, color: ANSI.fgRed },
    { key: '3', id: 'live', label: `live (${state.live.length})`, color: ANSI.fgGreen },
  ];
  const tabRow = tabs
    .map((t) => {
      const active = state.tab === t.id;
      const inner = `[${t.key}] ${t.label}`;
      return active
        ? `${ANSI.bold}${ANSI.reverse}${t.color} ${inner} ${ANSI.reset}`
        : `${ANSI.fgMuted} ${inner} ${ANSI.reset}`;
    })
    .join(' ');
  const busyTag = state.busy ? `${ANSI.fgCyan}sync…${ANSI.reset}` : '';
  const availTabW = w - (busyTag ? visibleLength(busyTag) + 3 : 2);
  const clampedTabs = truncateAnsi(tabRow, Math.max(10, availTabW));
  const tabGap = Math.max(1, w - visibleLength(clampedTabs) - visibleLength(busyTag) - 2);
  lines.push(fitWidth(` ${clampedTabs}${' '.repeat(tabGap)}${busyTag} `, w));

  // Main split panes
  const bodyRows = h - 6; // header + tabs + top border + bottom border + status + keys
  const leftW = Math.max(26, Math.min(46, Math.floor((w - 3) * 0.42)));
  const rightW = w - leftW - 3; // left │ middle │ right

  const border = ANSI.fgBorder;
  lines.push(
    `${border}┌${'─'.repeat(leftW)}┬${'─'.repeat(rightW)}┐${ANSI.reset}`
  );

  const list = getActiveList(state);
  clampSelection(state);

  // Keep selection inside scroll window
  if (state.selected < state.scroll) state.scroll = state.selected;
  if (state.selected >= state.scroll + bodyRows) {
    state.scroll = state.selected - bodyRows + 1;
  }
  if (state.scroll < 0) state.scroll = 0;

  // Build left pane lines
  const leftLines = [];
  if (list.length === 0) {
    const emptyMsg =
      state.tab === 'pending'
        ? 'no pending entries! all clear :3'
        : state.tab === 'blocked'
          ? 'no blocked entries recorded'
          : 'no live entries yet';
    leftLines.push(` ${ANSI.fgMuted}${truncatePlain(emptyMsg, leftW - 2)}${ANSI.reset}`);
  } else {
    for (let i = 0; i < bodyRows; i++) {
      const idx = state.scroll + i;
      if (idx >= list.length) break;
      const item = list[idx];
      const isSel = idx === state.selected;
      const marker = isSel ? '▸' : ' ';
      const name = sanitizeTerminalText(item.name || '?');
      const date = fmtShortDate(item.createdAt);
      const preview = sanitizeTerminalText(item.message || '');
      const tag =
        state.tab !== 'live' && item.moderation?.reason
          ? sanitizeTerminalText(item.moderation.reason).split(' ')[0]
          : '';
      const prefix = `${marker} ${name}`;
      const suffix = tag ? `${tag}` : date;
      const availForMsg = leftW - 2 - visibleLength(prefix) - visibleLength(suffix) - 4;
      let plain;
      if (availForMsg >= 6) {
        plain = `${prefix} · ${truncatePlain(preview, availForMsg)} ${suffix}`;
      } else {
        plain = `${truncatePlain(prefix, Math.max(8, leftW - 3 - visibleLength(suffix)))} ${suffix}`;
      }
      const padded = fitWidth(truncatePlain(plain, leftW - 2), leftW - 2);
      if (isSel) {
        leftLines.push(`${ANSI.bgSelect}${ANSI.bold}${ANSI.fgPink} ${padded} ${ANSI.reset}`);
      } else {
        leftLines.push(` ${padded} `);
      }
    }
  }

  // Build right pane (inspector) lines
  const rightLines = [];
  const innerRight = rightW - 2;
  const sel = list[state.selected];
  if (!sel) {
    rightLines.push(
      `${ANSI.fgMuted}${truncatePlain('select an entry to inspect details', innerRight)}${ANSI.reset}`
    );
  } else {
    const id = sanitizeTerminalText(sel.id || '');
    const name = sanitizeTerminalText(sel.name || '');
    const site = sel.site ? sanitizeTerminalText(sel.site) : '';
    rightLines.push(
      `${ANSI.bold}${ANSI.fgPink}${truncatePlain(name, innerRight)}${ANSI.reset}`
    );
    rightLines.push(
      `${ANSI.fgMuted}id: ${truncatePlain(id, innerRight - 4)}${ANSI.reset}`
    );
    rightLines.push(
      `${ANSI.fgMuted}at: ${truncatePlain(fmtFullDate(sel.createdAt, state.now), innerRight - 4)}${ANSI.reset}`
    );
    if (site) {
      rightLines.push(
        `${ANSI.fgCyan}site: ${truncatePlain(site, innerRight - 6)}${ANSI.reset}`
      );
    }
    rightLines.push(`${border}${'─'.repeat(Math.max(1, innerRight))}${ANSI.reset}`);

    const modBlock = [];
    if (sel.moderation) {
      const m = sel.moderation;
      const decision = sanitizeTerminalText(m.decision || 'review');
      const reason = sanitizeTerminalText(m.reason || 'unknown');
      const model = sanitizeTerminalText(m.model || 'unknown');
      const decisionColor = decision === 'block' ? ANSI.fgRed : ANSI.fgYellow;
      modBlock.push(`${border}${'─'.repeat(Math.max(1, innerRight))}${ANSI.reset}`);
      modBlock.push(
        `${decisionColor}${ANSI.bold}${truncatePlain(decision, 12)}${ANSI.reset} ${ANSI.fgMuted}· ${truncatePlain(reason, Math.max(4, innerRight - 10))}${ANSI.reset}`
      );
      modBlock.push(
        `${ANSI.fgMuted}model: ${truncatePlain(model, Math.max(4, innerRight - 7))}${ANSI.reset}`
      );
      if (m.error) {
        modBlock.push(
          `${ANSI.fgRed}error: ${truncatePlain(sanitizeTerminalText(m.error), Math.max(4, innerRight - 7))}${ANSI.reset}`
        );
      }
      if (m.scores && typeof m.scores === 'object') {
        const barW = Math.max(4, Math.min(20, innerRight - 27));
        for (const rule of RULE_ORDER) {
          if (typeof m.scores[rule] === 'number') {
            modBlock.push(renderScoreBar(rule, m.scores[rule], barW, innerRight));
          }
        }
      }
    }

    const wrappedMsg = wrapText(sel.message || '', innerRight);
    const maxMsgRows = Math.max(1, bodyRows - rightLines.length - modBlock.length);
    if (wrappedMsg.length <= maxMsgRows) {
      rightLines.push(...wrappedMsg);
    } else {
      for (let i = 0; i < maxMsgRows - 1; i++) {
        rightLines.push(wrappedMsg[i]);
      }
      rightLines.push(truncatePlain(wrappedMsg[maxMsgRows - 1] + ' …', innerRight));
    }

    rightLines.push(...modBlock);
  }

  for (let i = 0; i < bodyRows; i++) {
    const l = fitWidth(leftLines[i] || '', leftW);
    const rRaw = rightLines[i] || '';
    const r = ` ${fitWidth(rRaw, innerRight)} `;
    lines.push(`${border}│${ANSI.reset}${l}${border}│${ANSI.reset}${r}${border}│${ANSI.reset}`);
  }

  lines.push(
    `${border}└${'─'.repeat(leftW)}┴${'─'.repeat(rightW)}┘${ANSI.reset}`
  );

  // Status / confirm bar
  let statusLine;
  if (state.confirm) {
    const safePrompt = sanitizeTerminalText(state.confirm.prompt);
    statusLine = `${ANSI.bold}${ANSI.fgYellow} ${truncatePlain(safePrompt, w - 2)} ${ANSI.reset}`;
  } else if (state.error) {
    statusLine = `${ANSI.fgRed} err: ${truncatePlain(sanitizeTerminalText(state.error), w - 7)}${ANSI.reset}`;
  } else if (state.status) {
    statusLine = `${ANSI.fgGreen} ${truncatePlain(sanitizeTerminalText(state.status), w - 2)}${ANSI.reset}`;
  } else {
    statusLine = `${ANSI.fgMuted} ready${ANSI.reset}`;
  }
  lines.push(fitWidth(statusLine, w));

  // Keybindings bar
  const keys =
    state.tab === 'pending'
      ? '[j/k] move  [a] approve  [x] reject  [r] refresh  [1/2/3/tab] tabs  [q] quit'
      : state.tab === 'blocked'
        ? '[j/k] move  [a] rescue (approve)  [r] refresh  [1/2/3/tab] tabs  [q] quit'
        : '[j/k] move  [d] delete  [r] refresh  [1/2/3/tab] tabs  [q] quit';
  lines.push(fitWidth(`${ANSI.fgMuted} ${truncatePlain(keys, w - 2)}${ANSI.reset}`, w));

  return lines.join('\n');
}

export function resolveAdminToken(rawToken, { execFileSyncImpl = execFileSync } = {}) {
  const trimmed = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (trimmed && !trimmed.startsWith('op://')) {
    return trimmed;
  }

  const opArgs = trimmed
    ? ['read', trimmed]
    : ['item', 'get', DEFAULT_OP_ITEM, '--fields', 'label=password', '--reveal'];

  try {
    const out = execFileSyncImpl('op', opArgs, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: OP_TIMEOUT_MS,
    });
    const secret = String(out).trim();
    if (!secret) {
      throw new Error('1Password returned an empty value');
    }
    return secret;
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'ENOENT') {
      throw new Error(
        'GUESTBOOK_ADMIN_TOKEN not set and 1Password CLI (`op`) was not found on PATH'
      );
    }
    const stderr =
      err && typeof err === 'object' && err.stderr ? String(err.stderr).trim() : '';
    const detail = stderr || (err instanceof Error ? err.message : 'failed to read from 1Password');
    throw new Error(`1Password lookup failed: ${detail}`);
  }
}

function parseArgs(argv) {
  let baseUrl = process.env.GUESTBOOK_URL || DEFAULT_BASE_URL;
  let token = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      baseUrl = argv[++i];
    } else if (arg === '--token' && argv[i + 1]) {
      token = argv[++i];
    } else if (arg === '-h' || arg === '--help') {
      console.log(
        [
          'catmod.ing guestbook moderation TUI',
          '',
          'usage: node scripts/guestbook-tui.mjs [--url https://catmod.ing]',
          '',
          'token resolution (in order):',
          '  1. --token <value-or-op://ref>',
          '  2. GUESTBOOK_ADMIN_TOKEN in env or .dev.vars (literal token or op://vault/item/field)',
          `  3. 1Password CLI fallback: op item get ${DEFAULT_OP_ITEM} --fields label=password --reveal`,
          '',
          'env:',
          '  GUESTBOOK_URL           base URL override (default: https://catmod.ing)',
        ].join('\n')
      );
      process.exit(0);
    }
  }
  if (!token) token = readDevVar('GUESTBOOK_ADMIN_TOKEN');
  return { baseUrl, rawToken: token };
}

async function runTui() {
  const { baseUrl, rawToken } = parseArgs(process.argv.slice(2));
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('guestbook-tui requires an interactive TTY.');
    process.exit(1);
  }
  let token;
  try {
    token = resolveAdminToken(rawToken);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  let client;
  try {
    client = new GuestbookClient({ baseUrl, token });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  const state = {
    baseUrl,
    tab: 'pending',
    pending: [],
    blocked: [],
    live: [],
    selected: 0,
    scroll: 0,
    busy: false,
    status: 'loading...',
    error: '',
    confirm: null,
    now: Date.now(),
  };

  let cleanedUp = false;
  function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
    } catch {
      // ignore
    }
    process.stdout.write(ANSI.cursorShow + ANSI.altOff);
  }

  function draw() {
    state.now = Date.now();
    const cols = process.stdout.columns || 100;
    const rows = process.stdout.rows || 28;
    process.stdout.write(ANSI.clearHome + renderFrame(state, cols, rows));
  }

  async function refresh(statusMsg = '') {
    state.busy = true;
    state.error = '';
    draw();
    try {
      const data = await client.fetchAll();
      state.pending = data.pending;
      state.blocked = data.blocked;
      state.live = data.live;
      clampSelection(state);
      state.status =
        statusMsg ||
        `synced: ${data.pending.length} pending, ${data.blocked.length} blocked, ${data.live.length} live`;
    } catch (err) {
      state.error = err instanceof Error ? err.message : String(err);
    } finally {
      state.busy = false;
      draw();
    }
  }

  async function runAction(action, entry) {
    state.busy = true;
    state.error = '';
    state.confirm = null;
    draw();
    try {
      if (action === 'approve') await client.approve(entry.id);
      else if (action === 'reject') await client.reject(entry.id);
      else if (action === 'delete') await client.del(entry.id);

      const verb =
        action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'deleted';
      await refresh(`${verb} ${sanitizeTerminalText(entry.id)} (${sanitizeTerminalText(entry.name)})`);
    } catch (err) {
      state.busy = false;
      state.error = err instanceof Error ? err.message : String(err);
      draw();
    }
  }

  function switchTab(nextTab) {
    if (state.tab === nextTab) return;
    state.tab = nextTab;
    state.selected = 0;
    state.scroll = 0;
    state.confirm = null;
    draw();
  }

  const TAB_ORDER = ['pending', 'blocked', 'live'];

  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('uncaughtException', (err) => {
    cleanup();
    console.error(err);
    process.exit(1);
  });

  process.stdout.write(ANSI.altOn + ANSI.cursorHide);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  process.stdout.on('resize', draw);

  process.stdin.on('data', (chunk) => {
    // Ctrl+C always exits immediately, even if coalesced with another key
    if (chunk.includes('\x03')) {
      cleanup();
      process.exit(0);
    }
    if (state.busy) return;

    if (state.confirm) {
      if (chunk === 'y' || chunk === 'Y') {
        const { action, entry } = state.confirm;
        void runAction(action, entry);
      } else {
        state.confirm = null;
        state.status = 'cancelled';
        draw();
      }
      return;
    }

    const list = getActiveList(state);
    const sel = list[state.selected];

    if (chunk === 'q' || chunk === 'Q') {
      cleanup();
      process.exit(0);
    } else if (chunk === 'j' || chunk === '\x1b[B') {
      if (state.selected < list.length - 1) {
        state.selected++;
        draw();
      }
    } else if (chunk === 'k' || chunk === '\x1b[A') {
      if (state.selected > 0) {
        state.selected--;
        draw();
      }
    } else if (chunk === 'g') {
      state.selected = 0;
      draw();
    } else if (chunk === 'G') {
      state.selected = Math.max(0, list.length - 1);
      draw();
    } else if (chunk === '1') {
      switchTab('pending');
    } else if (chunk === '2') {
      switchTab('blocked');
    } else if (chunk === '3') {
      switchTab('live');
    } else if (chunk === '\t' || chunk === 'l' || chunk === '\x1b[C') {
      const idx = (TAB_ORDER.indexOf(state.tab) + 1) % TAB_ORDER.length;
      switchTab(TAB_ORDER[idx]);
    } else if (chunk === '\x1b[Z' || chunk === 'h' || chunk === '\x1b[D') {
      const idx = (TAB_ORDER.indexOf(state.tab) + TAB_ORDER.length - 1) % TAB_ORDER.length;
      switchTab(TAB_ORDER[idx]);
    } else if (chunk === 'r' || chunk === 'R') {
      void refresh();
    } else if (chunk === 'a' && sel && state.tab === 'pending') {
      void runAction('approve', sel);
    } else if (chunk === 'a' && sel && state.tab === 'blocked') {
      state.confirm = {
        action: 'approve',
        entry: sel,
        prompt: `rescue blocked entry ${sanitizeTerminalText(sel.id)} by "${sanitizeTerminalText(sel.name)}" into live guestbook? [y/N]`,
      };
      draw();
    } else if (chunk === 'x' && sel && state.tab === 'pending') {
      state.confirm = {
        action: 'reject',
        entry: sel,
        prompt: `reject pending entry ${sanitizeTerminalText(sel.id)} by "${sanitizeTerminalText(sel.name)}"? [y/N]`,
      };
      draw();
    } else if (chunk === 'd' && sel && state.tab === 'live') {
      state.confirm = {
        action: 'delete',
        entry: sel,
        prompt: `delete live entry ${sanitizeTerminalText(sel.id)} by "${sanitizeTerminalText(sel.name)}"? [y/N]`,
      };
      draw();
    }
  });

  draw();
  await refresh();
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  void runTui();
}
