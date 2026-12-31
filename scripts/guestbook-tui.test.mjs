import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GuestbookClient,
  parseEnvValue,
  renderFrame,
  resolveAdminToken,
  sanitizeTerminalText,
  validateBaseUrl,
  visibleLength,
  wrapText,
} from './guestbook-tui.mjs';

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

test('sanitizeTerminalText strips ANSI CSI, OSC, C1 controls, and bidi overrides', () => {
  const hostile =
    'hi \x1b]52;c;evil\x07\x1b[31mred\x1b[0m \u202espoof\x9b2J\nline2';
  assert.equal(sanitizeTerminalText(hostile), 'hi red spoof line2');
  assert.equal(
    sanitizeTerminalText(hostile, { preserveNewlines: true }),
    'hi red spoof\nline2'
  );
});

test('wrapText wraps long lines and preserves explicit newlines', () => {
  const lines = wrapText('hello world this is a long message\nsecond line', 14);
  assert.deepEqual(lines, ['hello world', 'this is a long', 'message', 'second line']);
});

test('renderFrame fits exact column width on wide and narrow terminals across tabs', () => {
  const sampleState = {
    baseUrl: 'https://catmod.ing',
    tab: 'pending',
    pending: [
      {
        id: 'm1234-abc',
        name: 'friend\x1b[31m',
        site: 'https://example.org',
        message: 'check out my zine! it is super cool and has lots of art',
        createdAt: Date.parse('2026-12-30T10:00:00Z'),
        moderation: {
          model: 'jev-1.16.0',
          decision: 'review',
          reason: 'spam (0.62)',
          scores: {
            spam: 0.62,
            harassment_or_hate: 0.01,
            doxxing_or_pii: 0.0,
            unsafe_or_illegal: 0.02,
            prompt_injection: 0.0,
          },
        },
      },
    ],
    blocked: [],
    live: [
      {
        id: 'seed-kitty',
        name: 'kitty',
        site: 'https://catmod.ing',
        message: 'welcome to catmod.ing :3',
        createdAt: Date.parse('2026-12-25T05:00:00Z'),
      },
    ],
    selected: 0,
    scroll: 0,
    busy: false,
    status: 'synced',
    error: '',
    confirm: null,
    now: Date.parse('2026-12-30T10:15:00Z'),
  };

  for (const [cols, rows] of [
    [110, 28],
    [60, 18],
  ]) {
    for (const tab of ['pending', 'blocked', 'live']) {
      const frame = renderFrame({ ...sampleState, tab }, cols, rows);
      const lines = frame.split('\n');
      assert.equal(lines.length, rows, `expected ${rows} lines for ${cols}x${rows} tab=${tab}`);
      for (const line of lines) {
        const plain = stripAnsi(line);
        assert.ok(
          [...plain].length <= cols,
          `line overflowed ${cols} cols (${[...plain].length}): ${plain}`
        );
      }
      assert.ok(!frame.includes('\x1b[31m'), 'untrusted escape must be stripped');
    }
  }
});

test('GuestbookClient fetches moderation + live entries and posts actions with bearer auth', async () => {
  const calls = [];
  const client = new GuestbookClient({
    baseUrl: 'https://catmod.ing/',
    token: 'tok-123',
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init?.method || 'GET', headers: init?.headers, body: init?.body });
      if (url === 'https://catmod.ing/api/guestbook/moderation' && (!init?.method || init.method === 'GET')) {
        return Response.json({ pending: [{ id: 'p1' }], blocked: [{ id: 'b1' }] });
      }
      if (url === 'https://catmod.ing/api/guestbook') {
        return Response.json({ entries: [{ id: 'l1' }] });
      }
      if (url === 'https://catmod.ing/api/guestbook/moderation' && init?.method === 'POST') {
        return Response.json({ ok: true });
      }
      return new Response('not found', { status: 404 });
    },
  });

  const all = await client.fetchAll();
  assert.equal(all.pending.length, 1);
  assert.equal(all.blocked.length, 1);
  assert.equal(all.live.length, 1);

  await client.approve('p1');
  await client.reject('p1');
  await client.del('l1');

  const postBodies = calls
    .filter((c) => c.method === 'POST')
    .map((c) => ({ auth: c.headers.Authorization, body: JSON.parse(c.body) }));

  assert.deepEqual(postBodies, [
    { auth: 'Bearer tok-123', body: { action: 'approve', id: 'p1' } },
    { auth: 'Bearer tok-123', body: { action: 'reject', id: 'p1' } },
    { auth: 'Bearer tok-123', body: { action: 'delete', id: 'l1' } },
  ]);
});

test('resolveAdminToken supports literal token, op:// ref, and default 1Password item fallback', () => {
  assert.equal(resolveAdminToken('literal-tok'), 'literal-tok');

  const opCalls = [];
  const fakeExec = (cmd, args) => {
    opCalls.push({ cmd, args });
    return 'secret-from-1p\n';
  };

  assert.equal(
    resolveAdminToken('op://Personal/catmod.ing-moderation/password', { execFileSyncImpl: fakeExec }),
    'secret-from-1p'
  );
  assert.equal(resolveAdminToken('', { execFileSyncImpl: fakeExec }), 'secret-from-1p');

  assert.deepEqual(opCalls, [
    { cmd: 'op', args: ['read', 'op://Personal/catmod.ing-moderation/password'] },
    { cmd: 'op', args: ['item', 'get', 'catmod.ing-moderation', '--fields', 'label=password', '--reveal'] },
  ]);

    assert.throws(
    () =>
      resolveAdminToken('', {
        execFileSyncImpl: () => {
          const err = new Error('spawn op ENOENT');
          err.code = 'ENOENT';
          throw err;
        },
      }),
    /1Password CLI/
  );
});

test('parseEnvValue trims whitespace around quotes and strips inline comments', () => {
  assert.equal(parseEnvValue('"abc123"   '), 'abc123');
  assert.equal(parseEnvValue(" 'hello'  "), 'hello');
  assert.equal(parseEnvValue('raw_token # trailing comment'), 'raw_token');
});

test('validateBaseUrl refuses non-HTTPS base URLs except localhost/127.0.0.1', () => {
  assert.equal(validateBaseUrl('https://catmod.ing/'), 'https://catmod.ing');
  assert.equal(validateBaseUrl('https://catmod.ing/api/'), 'https://catmod.ing/api');
  assert.equal(validateBaseUrl('http://localhost:8787/'), 'http://localhost:8787');
  assert.equal(validateBaseUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');

  assert.throws(() => validateBaseUrl('http://evil.example'), /https:\/\//);
  assert.throws(() => validateBaseUrl('http://catmod.ing'), /https:\/\//);
  assert.throws(() => validateBaseUrl('ftp://catmod.ing'), /https:\/\//);
  assert.throws(() => validateBaseUrl('not a url'), /valid URL/);
  assert.throws(
    () =>
      new GuestbookClient({
        baseUrl: 'http://evil.example',
        token: 'tok',
        fetchImpl: async () => new Response('nope'),
      }),
    /https:\/\//
  );
});

test('renderFrame handles wide CJK/emoji, busy 3-digit tabs at 60x16, long URLs, and tiny terminals', () => {
  const bigList = Array.from({ length: 120 }, (_, i) => ({
    id: `id-\x1b[31m${i}`,
    name: '猫🐈‍⬛friend',
    site: 'https://example.org',
    message: 'こんにちは世界 '.repeat(25),
    createdAt: Date.parse('2026-12-30T10:00:00Z'),
    moderation: {
      model: 'jev-1.16.0',
      decision: '\x1b[31mreview',
      reason: 'spam (0.62)',
      scores: {
        spam: 0.62,
        harassment_or_hate: 0.01,
        doxxing_or_pii: 0.0,
        unsafe_or_illegal: 0.02,
        prompt_injection: 0.0,
      },
    },
  }));

  const frame = renderFrame(
    {
      baseUrl: 'https://very-long-staging-subdomain.catmod.ing/some/extra/path',
      tab: 'pending',
      pending: bigList,
      blocked: bigList,
      live: bigList,
      selected: 0,
      scroll: 0,
      busy: true,
      status: 'synced',
      error: '',
      confirm: null,
      now: Date.parse('2026-12-30T10:15:00Z'),
    },
    60,
    16
  );

  const lines = frame.split('\n');
  assert.equal(lines.length, 16);
  for (const line of lines) {
    assert.ok(
      visibleLength(line) <= 60,
      `line display width overflowed 60 (${visibleLength(line)}): ${stripAnsi(line)}`
    );
  }
  assert.ok(!frame.includes('\x1b[31m'), 'must strip untrusted ANSI from id/decision');

  const tiny = renderFrame(
    { baseUrl: 'https://catmod.ing', tab: 'pending', pending: [], blocked: [], live: [], selected: 0, scroll: 0 },
    40,
    10
  );
  assert.match(stripAnsi(tiny), /terminal too small/);
});
