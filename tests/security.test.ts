import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeCssValue,
  isSafePropName,
  isSafeUrl,
  isUrlAttributeName,
  sanitizeCss,
} from '../src/vdomSanitize.ts';
import {
  isSafeAuthUrl,
  isSafeHttpUrl,
  isSafeVdomMediaUrl,
  isValidIPv4,
  sanitizeHostLabel,
} from '../src/netSafety.ts';

test('isSafeUrl blocks control-char/obfuscated schemes, protocol-relative paths, and SVG data URLs', () => {
  assert.equal(isSafeUrl('https://catmod.ing/'), true);
  assert.equal(isSafeUrl('http://localhost:8787/x'), true);
  assert.equal(isSafeUrl('/relative/path'), true);
  assert.equal(isSafeUrl('#fragment'), true);
  assert.equal(isSafeUrl('data:image/png;base64,AAAA'), true);
  assert.equal(isSafeUrl('data:image/jpeg;base64,AAAA'), true);
  assert.equal(isSafeUrl('data:image/webp;base64,AAAA'), true);

  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('JaVaScRiPt:alert(1)'), false);
  assert.equal(isSafeUrl('java\tscript:alert(1)'), false);
  assert.equal(isSafeUrl('\x00javascript:alert(1)'), false);
  assert.equal(isSafeUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeUrl('//evil.example/x'), false);
  assert.equal(isSafeUrl('/\\evil.example/x'), false);
  assert.equal(isSafeUrl('\\\\evil.example/x'), false);
  assert.equal(isSafeUrl('blob:https://evil.example/x'), false);
});

test('VDOM prop allowlist normalizes case and blocks event/xlink/ref/srcdoc/formaction bypasses', () => {
  assert.equal(isUrlAttributeName('HREF'), true);
  assert.equal(isUrlAttributeName('SrCsEt'), true);
  assert.equal(isSafePropName('className'), true);
  assert.equal(isSafePropName('HREF'), true);
  assert.equal(isSafePropName('data-canvas-id'), true);
  assert.equal(isSafePropName('aria-label'), true);

  for (const blocked of [
    'onClick',
    'ONCLICK',
    'onmouseover',
    'OnFocus',
    'ref',
    'REF',
    'srcdoc',
    'srcDoc',
    'dangerouslySetInnerHTML',
    'innerHTML',
    'outerHTML',
    'formAction',
    'xlink:href',
    'xlinkHref',
    'xlink:show',
  ]) {
    assert.equal(isSafePropName(blocked), false, `expected ${blocked} to be blocked`);
  }
});

test('sanitizeCss removes nested style-close bypasses, expression, @import, javascript:, and url()', () => {
  const styleBypass = sanitizeCss('</sty</stylele><img src=x onerror=alert(1)>');
  assert.ok(!/<\/style/i.test(styleBypass));

  const css = sanitizeCss(
    '@import url("https://evil.example/x.css"); body { width: expression(alert(1)); background: url(https://evil.example/p.png); color: red; } a { x: javascript:alert(1) }'
  );
  assert.ok(!/@import/i.test(css));
  assert.ok(!/expression\s*\(/i.test(css));
  assert.ok(!/javascript\s*:/i.test(css));
  assert.ok(!/url\s*\(/i.test(css));
  assert.ok(css.includes('color: red'));

  assert.equal(isSafeCssValue('red'), true);
  assert.equal(isSafeCssValue('url(https://evil.example/x)'), false);
  assert.equal(isSafeCssValue('expression(alert(1))'), false);
  assert.equal(isSafeCssValue('javascript:alert(1)'), false);
});

test('isSafeAuthUrl allows https and localhost http only', () => {
  assert.equal(isSafeAuthUrl('https://login.tailscale.com/a/abc123'), true);
  assert.equal(isSafeAuthUrl('http://localhost:3000/auth'), true);
  assert.equal(isSafeAuthUrl('http://127.0.0.1:8787/auth'), true);
  assert.equal(isSafeAuthUrl('http://evil.example/auth'), false);
  assert.equal(isSafeAuthUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAuthUrl('data:text/html,hi'), false);
  assert.equal(isSafeAuthUrl('not a url'), false);
});

test('isValidIPv4 accepts strict IPv4 only and sanitizeHostLabel strips shell metacharacters', () => {
  assert.equal(isValidIPv4('100.64.0.1'), true);
  assert.equal(isValidIPv4('192.168.1.1'), true);
  assert.equal(isValidIPv4('0.0.0.0'), true);
  assert.equal(isValidIPv4('255.255.255.255'), true);

  for (const bad of [
    '1.2.3',
    '999.1.1.1',
    '1.2.3.4; rm -rf /',
    '1.2.3.4\n',
    '::1',
    'example.com',
    '',
  ]) {
    assert.equal(isValidIPv4(bad), false, `expected ${JSON.stringify(bad)} to be invalid`);
  }

  const sanitized = sanitizeHostLabel('foo;bar baz\n$(id)');
  assert.match(sanitized, /^[a-zA-Z0-9-]+$/);
  assert.equal(sanitizeHostLabel('my-host'), 'my-host');
  assert.equal(sanitizeHostLabel(''), 'catmod-riscv');
});

test('isSafeHttpUrl and isSafeVdomMediaUrl reject unsafe link and local media schemes', () => {
  assert.equal(isSafeHttpUrl('https://www.last.fm/user/kittydigital'), true);
  assert.equal(isSafeHttpUrl('http://example.org/track'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('//evil.example/x'), false);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
  assert.equal(isSafeHttpUrl(''), false);

  assert.equal(isSafeVdomMediaUrl('/vm/assets/fmo.m4a'), true);
  assert.equal(isSafeVdomMediaUrl('/api/media?x=1'), true);
  assert.equal(isSafeVdomMediaUrl('//evil.example/x.m4a'), false);
  assert.equal(isSafeVdomMediaUrl('https://evil.example/x.m4a'), false);
  assert.equal(isSafeVdomMediaUrl('/a/../secret'), false);
  assert.equal(isSafeVdomMediaUrl('/a\\..\\secret'), false);
});
