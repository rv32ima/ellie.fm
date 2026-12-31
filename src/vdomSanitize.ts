// Security helpers for guest-supplied VDOM trees and CSS (virtio-dom /dev/dom0).

const URL_ATTRS = new Set([
  'href',
  'src',
  'action',
  'xlink:href',
  'xlinkhref',
  'formaction',
  'srcset',
  'poster',
  'data',
  'srcdoc',
  'ref',
  'cite',
]);

const ALWAYS_BLOCKED_ATTRS = new Set([
  'dangerouslysetinnerhtml',
  'innerhtml',
  'outerhtml',
  'srcdoc',
  'ref',
  'formaction',
  'xlink:href',
  'xlinkhref',
]);

// Lowercase allowlist of benign DOM/SVG/HTML attributes.
const SAFE_ATTRS = new Set([
  // Global / accessibility
  'class',
  'classname',
  'id',
  'style',
  'title',
  'lang',
  'dir',
  'role',
  'hidden',
  'tabindex',
  'draggable',
  'translate',
  'spellcheck',
  'contenteditable',
  'slot',
  'part',
  'is',
  // Links & media
  'href',
  'target',
  'rel',
  'download',
  'hreflang',
  'src',
  'alt',
  'width',
  'height',
  'loading',
  'decoding',
  'crossorigin',
  'referrerpolicy',
  'sizes',
  'action',
  'method',
  'enctype',
  'name',
  'value',
  // Forms & controls
  'type',
  'checked',
  'defaultvalue',
  'defaultchecked',
  'disabled',
  'readonly',
  'required',
  'placeholder',
  'maxlength',
  'minlength',
  'min',
  'max',
  'step',
  'pattern',
  'rows',
  'cols',
  'wrap',
  'multiple',
  'selected',
  'autocomplete',
  'autofocus',
  'inputmode',
  'enterkeyhint',
  'accept',
  'capture',
  'list',
  'size',
  'for',
  'htmlfor',
  'form',
  'novalidate',
  'label',
  'open',
  'reversed',
  'start',
  'low',
  'high',
  'optimum',
  // SVG
  'viewbox',
  'preserveaspectratio',
  'xmlns',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'transform',
  'points',
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'vector-effect',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'text-anchor',
  'dominant-baseline',
  'font-size',
  'font-weight',
  'font-family',
  'letter-spacing',
  'pathlength',
  'clip-path',
  'fill-opacity',
]);

export function isUrlAttributeName(name: string): boolean {
  return URL_ATTRS.has(name.trim().toLowerCase());
}

export function isSafePropName(name: string): boolean {
  const kl = name.trim().toLowerCase();
  if (!kl) return false;
  if (kl.startsWith('on')) return false;
  if (ALWAYS_BLOCKED_ATTRS.has(kl)) return false;
  if (kl.startsWith('xlink')) return false;
  if (kl.startsWith('data-') || kl.startsWith('aria-')) return true;
  return SAFE_ATTRS.has(kl);
}

export function isSafeUrl(val: string): boolean {
  // Browsers ignore ASCII control chars inside URL schemes (e.g. java\tscript:).
  const cleaned = val.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const lower = cleaned.toLowerCase();
  if (!lower) return true;

  // Reject protocol-relative and backslash-obfuscated network paths.
  if (lower.startsWith('//') || lower.startsWith('/\\') || lower.startsWith('\\')) {
    return false;
  }

  // Only base64 raster images; never SVG/HTML data documents.
  if (lower.startsWith('data:')) {
    return /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(lower);
  }

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(lower);
  if (scheme) {
    const proto = scheme[1].toLowerCase();
    return proto === 'http' || proto === 'https';
  }

  // Relative path, fragment, or query string.
  return true;
}

export function isSafeCssValue(value: string): boolean {
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '');
  return !/(?:expression\s*\(|@import\b|javascript\s*:|vbscript\s*:|url\s*\(|<\/style)/i.test(
    cleaned
  );
}

export function sanitizeCss(raw: string): string {
  let css = typeof raw === 'string' ? raw : '';
  let prev = '';
  let guard = 0;
  while (css !== prev && guard++ < 10) {
    prev = css;
    css = css
      .replace(/<\/style/gi, '')
      .replace(/@import\b/gi, '/* blocked */')
      .replace(/expression\s*\(/gi, '/* blocked */(')
      .replace(/url\s*\(/gi, '/* blocked */(')
      .replace(/javascript\s*:/gi, '/* blocked */:')
      .replace(/vbscript\s*:/gi, '/* blocked */:');
  }
  // Guarantee no </style sequence survives nested/reconstructed inputs.
  let safety = 0;
  while (/<\/style/i.test(css) && safety++ < 100) {
    css = css.replace(/<\/style/gi, '');
  }
  return css;
}
