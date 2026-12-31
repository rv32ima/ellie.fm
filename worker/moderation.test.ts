import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import {
  JEV_ENDPOINT,
  JEV_MODEL,
  MODERATION_RULES,
  TURNSTILE_VERIFY_ENDPOINT,
  buildDiscordGuestbookPayload,
  evaluateScores,
  extractScores,
  moderateGuestbookEntry,
  verifyTurnstileToken,
  type ModerationRule,
} from './moderation.ts';

function makeScores(overrides: Partial<Record<ModerationRule, number>> = {}): Record<ModerationRule, number> {
  return {
    spam: 0.02,
    harassment_or_hate: 0.01,
    doxxing_or_pii: 0.01,
    unsafe_or_illegal: 0.01,
    prompt_injection: 0.0,
    ...overrides,
  };
}

function makeJevResponse(
  overrides: Partial<Record<ModerationRule, number>> = {},
  model = JEV_MODEL
) {
  const scores = makeScores(overrides);
  const answers: Record<string, { type: 'noul'; noul: number }> = {};
  for (const rule of MODERATION_RULES) {
    answers[rule] = { type: 'noul', noul: scores[rule] };
  }
  return { model, answers };
}

class MemoryR2Bucket {
  private map = new Map<string, { value: string; etag: string }>();
  private seq = 0;

  async get(key: string) {
    const item = this.map.get(key);
    if (!item) return null;
    const value = item.value;
    return {
      body: new ReadableStream<Uint8Array>(),
      size: value.length,
      httpEtag: `"${item.etag}"`,
      etag: item.etag,
      writeHttpMetadata() {},
      async text() {
        return value;
      },
    };
  }

  async head(key: string) {
    const item = this.map.get(key);
    if (!item) return null;
    return {
      size: item.value.length,
      httpEtag: `"${item.etag}"`,
      etag: item.etag,
      writeHttpMetadata() {},
    };
  }

  async put(
    key: string,
    value: string | ArrayBuffer | ReadableStream,
    options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }
  ) {
    const current = this.map.get(key);
    if (options?.onlyIf?.etagMatches !== undefined) {
      if (!current || current.etag !== options.onlyIf.etagMatches) return null;
    }
    if (options?.onlyIf?.etagDoesNotMatch === '*' && current) {
      return null;
    }
    const text = typeof value === 'string' ? value : '';
    const etag = `etag-${++this.seq}`;
    this.map.set(key, { value: text, etag });
    return this.get(key);
  }
}

function makeCtx() {
  const tasks: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(p: Promise<unknown>) {
        tasks.push(p);
      },
    },
    async flush() {
      await Promise.all(tasks);
    },
  };
}

function makeEnv(bucket: MemoryR2Bucket, overrides: Record<string, unknown> = {}) {
  return {
    ASSETS: {
      async fetch() {
        return new Response('ok');
      },
    },
    MEDIA: bucket,
    TYPESAFE_API_KEY: 'ts_test_key',
    GUESTBOOK_ADMIN_TOKEN: 'super-secret-admin-token',
    DISCORD_WEBHOOK_URL: 'https://discord.example/api/webhooks/123/abc',
    ...overrides,
  };
}

test('extractScores validates all expected noul rules and bounds', () => {
  const good = extractScores(makeJevResponse({ spam: 0.55 }));
  assert.deepEqual(good, makeScores({ spam: 0.55 }));

  assert.equal(extractScores(null), null);
  assert.equal(extractScores({ answers: {} }), null);
  assert.equal(
    extractScores({
      answers: {
        ...makeJevResponse().answers,
        spam: { type: 'noul', noul: 1.5 },
      },
    }),
    null
  );
  assert.equal(
    extractScores({
      answers: {
        ...makeJevResponse().answers,
        spam: { type: 'noul', noul: Number.NaN },
      },
    }),
    null
  );
});

test('evaluateScores applies 3-band thresholds and prioritizes block over review', () => {
  const clean = evaluateScores(makeScores(), JEV_MODEL);
  assert.equal(clean.decision, 'allow');

  const doxReview = evaluateScores(makeScores({ doxxing_or_pii: 0.36 }), JEV_MODEL);
  assert.equal(doxReview.decision, 'review');
  assert.match(doxReview.reason, /^doxxing_or_pii/);

  const mixed = evaluateScores(
    makeScores({ spam: 0.65, harassment_or_hate: 0.88 }),
    JEV_MODEL
  );
  assert.equal(mixed.decision, 'block');
  assert.match(mixed.reason, /^harassment_or_hate/);
});

test('moderateGuestbookEntry sends structured state and fails to review on API error or timeout', async () => {
  let capturedBody: Record<string, unknown> | null = null;
  const okRes = await moderateGuestbookEntry(
    { name: 'luna', site: 'https://t4t.net', message: 'awawawawa cute site!! :3' },
    'ts_key',
    {
      fetchImpl: (async (url, init) => {
        assert.equal(url, JEV_ENDPOINT);
        capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return Response.json(makeJevResponse());
      }) as typeof fetch,
    }
  );
  assert.equal(okRes.decision, 'allow');
  assert.equal(capturedBody?.['model'], JEV_MODEL);
  assert.deepEqual(capturedBody?.['state'], {
    context:
      'Public personal website guestbook entry for catmod.ing (a playful trans/queer indie-web site where friendly, silly, or playfully unhinged notes are encouraged).',
    author_name: 'luna',
    website: 'https://t4t.net',
    message: 'awawawawa cute site!! :3',
  });

  const errRes = await moderateGuestbookEntry(
    { name: 'luna', message: 'hi' },
    'ts_key',
    {
      fetchImpl: (async () => new Response('payment required', { status: 402 })) as typeof fetch,
    }
  );
  assert.equal(errRes.decision, 'review');
  assert.equal(errRes.reason, 'jev_http_402');
  assert.equal(errRes.scores, null);

  const timeoutRes = await moderateGuestbookEntry(
    { name: 'luna', message: 'hi' },
    'ts_key',
    {
      timeoutMs: 15,
      fetchImpl: ((_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })) as typeof fetch,
    }
  );
  assert.equal(timeoutRes.decision, 'review');
  assert.equal(timeoutRes.reason, 'jev_timeout');
});

test('buildDiscordGuestbookPayload disables mentions and sets titles per kind', () => {
  const pub = buildDiscordGuestbookPayload({
    kind: 'published',
    id: 'pub-1',
    name: '@everyone',
    message: '@here hiiii',
    reason: 'clean',
    model: JEV_MODEL,
    scores: makeScores(),
  });
  assert.deepEqual(pub.allowed_mentions, { parse: [] });
  assert.equal(pub.embeds[0].title, 'new guestbook entry');

  const rev = buildDiscordGuestbookPayload({
    kind: 'review',
    id: 'abc-1',
    name: '@everyone',
    message: '@here check this out',
    reason: 'spam (0.62)',
    model: JEV_MODEL,
    scores: makeScores({ spam: 0.62 }),
  });
  assert.deepEqual(rev.allowed_mentions, { parse: [] });
  assert.equal(rev.embeds[0].title, 'guestbook entry pending review');

  const blk = buildDiscordGuestbookPayload({
    kind: 'blocked',
    id: 'blk-1',
    name: 'spammer',
    message: 'buy backlinks',
    reason: 'spam (0.96)',
    model: JEV_MODEL,
    scores: makeScores({ spam: 0.96 }),
  });
  assert.deepEqual(blk.allowed_mentions, { parse: [] });
  assert.equal(blk.embeds[0].title, 'guestbook entry auto-blocked');
});

test('worker end-to-end: honeypot, clean publish, review+discord+approve, block+rescue, rate limit, admin auth', async () => {
  const originalFetch = globalThis.fetch;
  const bucket = new MemoryR2Bucket();
  const env = makeEnv(bucket);

  let jevCalls = 0;
  let nextJev: () => Response = () => Response.json(makeJevResponse());
  const discordCalls: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === JEV_ENDPOINT) {
      jevCalls++;
      return nextJev();
    }
    if (url === env.DISCORD_WEBHOOK_URL) {
      discordCalls.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected fetch to ${url}`);
  }) as typeof fetch;

  try {
    // 1. Honeypot skips Jev
    const hpRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '1.1.1.1' },
        body: JSON.stringify({ name: 'bot', message: 'buy pills', hp: 'filled' }),
      }),
      env
    );
    assert.equal(hpRes.status, 200);
    assert.equal(jevCalls, 0);

    // 2. Clean post publishes immediately (201) and posts to Discord
    const { ctx: cleanCtx, flush: flushClean } = makeCtx();
    const cleanRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '2.2.2.2' },
        body: JSON.stringify({
          name: 'luna',
          site: 't4t.net',
          message: 'hiiii cute site aslkdjfh :333',
        }),
      }),
      env,
      cleanCtx
    );
    await flushClean();
    assert.equal(cleanRes.status, 201);
    assert.equal(jevCalls, 1);
    assert.equal(discordCalls.length, 1);
    const cleanJson = (await cleanRes.json()) as { entry: { id: string }; total: number };
    assert.equal(cleanJson.total, 2);

    // 3. Same IP hitting cooldown gets 429 WITHOUT calling Jev or Discord
    const rlRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '2.2.2.2' },
        body: JSON.stringify({ name: 'luna', message: 'second post too fast' }),
      }),
      env
    );
    assert.equal(rlRes.status, 429);
    assert.equal(jevCalls, 1);
    assert.equal(discordCalls.length, 1);

    // 4. Borderline post goes to pending queue (202), bumps rl, notifies Discord
    nextJev = () => Response.json(makeJevResponse({ spam: 0.62 }));
    const { ctx: reviewCtx, flush: flushReview } = makeCtx();
    const reviewRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '3.3.3.3' },
        body: JSON.stringify({ name: 'friend', message: 'check out my zine maybe?' }),
      }),
      env,
      reviewCtx
    );
    await flushReview();
    assert.equal(reviewRes.status, 202);
    assert.equal(jevCalls, 2);
    const reviewJson = (await reviewRes.json()) as { pending: boolean; id: string; total: number };
    assert.equal(reviewJson.pending, true);
    assert.equal(reviewJson.total, 2); // still not published
    assert.equal(discordCalls.length, 2);
    assert.deepEqual(discordCalls[1].allowed_mentions, { parse: [] });

    // Confirm IP 3.3.3.3 is now rate-limited without triggering Jev
    const rlAfterReview = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '3.3.3.3' },
        body: JSON.stringify({ name: 'friend', message: 'trying again' }),
      }),
      env
    );
    assert.equal(rlAfterReview.status, 429);
    assert.equal(jevCalls, 2);

    // 5. Obvious spam hard-blocks (422), bumps rl, logs to blocked ring, notifies Discord
    nextJev = () => Response.json(makeJevResponse({ spam: 0.96 }));
    const { ctx: blockCtx, flush: flushBlock } = makeCtx();
    const blockRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '4.4.4.4' },
        body: JSON.stringify({ name: 'seo', message: 'BUY CHEAP BACKLINKS NOW' }),
      }),
      env,
      blockCtx
    );
    await flushBlock();
    assert.equal(blockRes.status, 422);
    assert.equal(jevCalls, 3);
    assert.equal(discordCalls.length, 3);

    // Confirm IP 4.4.4.4 is now rate-limited without triggering Jev
    const rlAfterBlock = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '4.4.4.4' },
        body: JSON.stringify({ name: 'seo', message: 'probe 2' }),
      }),
      env
    );
    assert.equal(rlAfterBlock.status, 429);
    assert.equal(jevCalls, 3);

    // 6. Jev outage fails safely to pending (202) and pings Discord
    nextJev = () => new Response('upstream down', { status: 503 });
    const { ctx: outageCtx, flush: flushOutage } = makeCtx();
    const outageRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '5.5.5.5' },
        body: JSON.stringify({ name: 'cat', message: 'meow during outage' }),
      }),
      env,
      outageCtx
    );
    await flushOutage();
    assert.equal(outageRes.status, 202);
    assert.equal(discordCalls.length, 4);
    const outageJson = (await outageRes.json()) as { id: string };

    // 7. Admin auth guards
    const unconfiguredAdmin = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation'),
      makeEnv(bucket, { GUESTBOOK_ADMIN_TOKEN: undefined })
    );
    assert.equal(unconfiguredAdmin.status, 503);

    const badAuth = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        headers: { Authorization: 'Bearer wrong-token' },
      }),
      env
    );
    assert.equal(badAuth.status, 401);

    // 8. Admin GET sees 2 pending + 1 blocked
    const listRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        headers: { Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}` },
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listJson = (await listRes.json()) as {
      pending: Array<{ id: string }>;
      blocked: Array<{ id: string }>;
      pendingCount: number;
      blockedCount: number;
    };
    assert.equal(listJson.pendingCount, 2);
    assert.equal(listJson.blockedCount, 1);

    // 9. Admin approve promotes pending entry into public guestbook
    const approveRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'approve', id: reviewJson.id }),
      }),
      env
    );
    assert.equal(approveRes.status, 200);
    const approveJson = (await approveRes.json()) as { total: number };
    assert.equal(approveJson.total, 3);

    // 10. Admin reject drops the outage entry from pending
    const rejectRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'reject', id: outageJson.id }),
      }),
      env
    );
    assert.equal(rejectRes.status, 200);
    const rejectJson = (await rejectRes.json()) as { pendingCount: number };
    assert.equal(rejectJson.pendingCount, 0);

    // 11. Admin approve can rescue a false positive from blocked too
    const rescueRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'approve', id: listJson.blocked[0].id }),
      }),
      env
    );
    assert.equal(rescueRes.status, 200);
    const rescueJson = (await rescueRes.json()) as { total: number };
    assert.equal(rescueJson.total, 4);

    // 12. Admin delete removes a published entry
    const delRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'delete', id: listJson.blocked[0].id }),
      }),
      env
    );
    assert.equal(delRes.status, 200);
    const delJson = (await delRes.json()) as { total: number };
    assert.equal(delJson.total, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('verifyTurnstileToken validates input, handles reject/outage, hostname/action mismatch, and verifies success', async () => {
  const missing = await verifyTurnstileToken('', 'secret');
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.status, 400);

  const rejected = await verifyTurnstileToken('bad-token', 'secret', '9.9.9.9', {
    fetchImpl: (async (url, init) => {
      assert.equal(url, TURNSTILE_VERIFY_ENDPOINT);
      const params = new URLSearchParams(String(init?.body));
      assert.equal(params.get('secret'), 'secret');
      assert.equal(params.get('response'), 'bad-token');
      assert.equal(params.get('remoteip'), '9.9.9.9');
      return Response.json({ success: false, 'error-codes': ['invalid-input-response'] });
    }) as typeof fetch,
  });
  assert.equal(rejected.ok, false);
  if (!rejected.ok) assert.equal(rejected.status, 403);

  const outage = await verifyTurnstileToken('tok', 'secret', undefined, {
    fetchImpl: (async () => new Response('err', { status: 502 })) as typeof fetch,
  });
  assert.equal(outage.ok, false);
  if (!outage.ok) assert.equal(outage.status, 503);

  const hostMismatch = await verifyTurnstileToken('tok', 'secret', '8.8.8.8', {
    expectedHostname: 'catmod.ing',
    allowedActions: ['guestbook', 'guestbook_vm'],
    fetchImpl: (async () =>
      Response.json({ success: true, hostname: 'evil.example', action: 'guestbook' })) as typeof fetch,
  });
  assert.equal(hostMismatch.ok, false);
  if (!hostMismatch.ok) {
    assert.equal(hostMismatch.status, 403);
    assert.deepEqual(hostMismatch.codes, ['hostname-mismatch']);
  }

  const actionMismatch = await verifyTurnstileToken('tok', 'secret', '8.8.8.8', {
    expectedHostname: 'catmod.ing',
    allowedActions: ['guestbook', 'guestbook_vm'],
    fetchImpl: (async () =>
      Response.json({ success: true, hostname: 'catmod.ing', action: 'login' })) as typeof fetch,
  });
  assert.equal(actionMismatch.ok, false);
  if (!actionMismatch.ok) {
    assert.equal(actionMismatch.status, 403);
    assert.deepEqual(actionMismatch.codes, ['action-mismatch']);
  }

  const ok = await verifyTurnstileToken('good-token', 'secret', '8.8.8.8', {
    expectedHostname: 'catmod.ing',
    allowedActions: ['guestbook', 'guestbook_vm'],
    fetchImpl: (async () =>
      Response.json({ success: true, hostname: 'catmod.ing', action: 'guestbook' })) as typeof fetch,
  });
  assert.equal(ok.ok, true);
});

test('worker enforces Turnstile (with hostname/action, xff split, null body guard, misconfig 503) before Jev', async () => {
  const originalFetch = globalThis.fetch;
  const bucket = new MemoryR2Bucket();
  const env = makeEnv(bucket, {
    TURNSTILE_SITE_KEY: '0x4AAAAAAATESTSITEKEY',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAATESTSECRET',
  });

  let turnstileCalls = 0;
  let jevCalls = 0;
  let turnstileOk = false;
  let lastTurnstileRemoteIp: string | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === TURNSTILE_VERIFY_ENDPOINT) {
      turnstileCalls++;
      const params = new URLSearchParams(String(init?.body));
      lastTurnstileRemoteIp = params.get('remoteip');
      return Response.json({
        success: turnstileOk,
        hostname: 'catmod.ing',
        action: 'guestbook',
      });
    }
    if (url === JEV_ENDPOINT) {
      jevCalls++;
      return Response.json(makeJevResponse());
    }
    if (url === env.DISCORD_WEBHOOK_URL) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected fetch to ${url}`);
  }) as typeof fetch;

  try {
    // JSON null / array bodies return 400 (never 500) on both POST endpoints
    const nullGuestbook = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'null',
      }),
      env
    );
    assert.equal(nullGuestbook.status, 400);

    const nullAdmin = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook/moderation', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GUESTBOOK_ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: 'null',
      }),
      env
    );
    assert.equal(nullAdmin.status, 400);

    // Single-key Turnstile misconfig (SECRET without SITE) returns 503
    const misconfigRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '6.6.6.6' },
        body: JSON.stringify({ name: 'test', message: 'hi' }),
      }),
      makeEnv(bucket, { TURNSTILE_SITE_KEY: undefined, TURNSTILE_SECRET_KEY: 'only-secret' })
    );
    assert.equal(misconfigRes.status, 503);

    // GET exposes turnstileSiteKey when both keys are configured
    const getRes = await worker.fetch(new Request('https://catmod.ing/api/guestbook'), env);
    const getJson = (await getRes.json()) as { turnstileSiteKey: string | null };
    assert.equal(getJson.turnstileSiteKey, '0x4AAAAAAATESTSITEKEY');

    // Missing token -> 400 without touching Turnstile or Jev
    const missingRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '6.6.6.6' },
        body: JSON.stringify({ name: 'bot', message: 'no token' }),
      }),
      env
    );
    assert.equal(missingRes.status, 400);
    assert.equal(turnstileCalls, 0);
    assert.equal(jevCalls, 0);

    // Invalid token + multi-IP x-forwarded-for extracts first IP cleanly -> 403 without touching Jev
    const badRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '6.6.6.6, 10.0.0.1' },
        body: JSON.stringify({ name: 'bot', message: 'bad token', turnstileToken: 'fake' }),
      }),
      env
    );
    assert.equal(badRes.status, 403);
    assert.equal(lastTurnstileRemoteIp, '6.6.6.6');
    assert.equal(turnstileCalls, 1);
    assert.equal(jevCalls, 0);

    // Valid long (1500-char) Turnstile token passes 4096-byte payload cap and reaches Jev
    turnstileOk = true;
    const { ctx, flush } = makeCtx();
    const okRes = await worker.fetch(
      new Request('https://catmod.ing/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '6.6.6.6' },
        body: JSON.stringify({
          name: 'human',
          message: 'verified human meow :3',
          turnstileToken: 't'.repeat(1500),
        }),
      }),
      env,
      ctx
    );
    await flush();
    assert.equal(okRes.status, 201);
    assert.equal(turnstileCalls, 2);
    assert.equal(jevCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
