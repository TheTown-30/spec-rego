// L072-uri: uri.parse, uri.is_valid. Its row is in DESIGN.md "Leaves".
// OPA's uri builtins (topdown/uri.go) wrap Go's net/url.Parse, so this is that parse byte for byte: fragment cut
// first, then scheme, query, opaque-or-authority, path; Go's per-component unescape rules and error texts.
// Decoded components come back as text, invalid UTF-8 as U+FFFD (how OPA's JSON answer writes them).
// uri.parse answers only the non-empty parts (scheme, hostname, port, path, raw_path, raw_query, fragment);
// uri.is_valid is false for a non-string and for "", else whether the parse succeeds.
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';
import { objectOf } from '../core/value.js';
const [PATH, HOST, ZONE, FRAGMENT] = ['path', 'host', 'zone', 'fragment'];
// The UTF-8 bytes of `s` (a lone surrogate encodes as U+FFFD, as Go's range over a string reads it).
function utf8Bytes(s) {
  const out = [];
  for (const ch of s) {
    let cp = ch.codePointAt(0);
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}
// The text of UTF-8 `bytes`: each valid sequence its character, each invalid byte U+FFFD (Go's utf8.DecodeRune).
function utf8Text(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i];
    const len = b < 0x80 ? 1 : b < 0xc2 ? 0 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : b < 0xf5 ? 4 : 0;
    let cp = len === 0 ? -1 : b & [0x7f, 0x1f, 0x0f, 0x07][len - 1];
    for (let j = 1; cp >= 0 && j < len; j += 1) {
      const c = bytes[i + j];
      if (c === undefined || (c & 0xc0) !== 0x80) cp = -1;
      else cp = (cp << 6) | (c & 0x3f);
    }
    const min = [0, 0, 0x80, 0x800, 0x10000][len];
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out += '�';
      i += 1;
    } else {
      out += String.fromCodePoint(cp);
      i += len;
    }
  }
  return out;
}
// Go's strconv.Quote of a byte string that may not be valid UTF-8 (an EscapeError's text): printable runes as
// themselves, the usual short escapes, other valid runes as \uNNNN, invalid bytes as \xNN.
function quoteBytes(bytes) {
  const short = { 7: '\\a', 8: '\\b', 9: '\\t', 10: '\\n', 11: '\\v', 12: '\\f', 13: '\\r', 34: '\\"', 92: '\\\\' };
  let out = '"';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (short[b] !== undefined) { out += short[b]; i += 1; continue; }
    if (b >= 0x20 && b < 0x7f) { out += String.fromCharCode(b); i += 1; continue; }
    const rest = utf8Text(bytes.slice(i, i + 4));
    const ch = [...rest][0];
    const cp = ch.codePointAt(0);
    const width = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (cp !== 0xfffd && i + width <= bytes.length && utf8Bytes(ch).every((x, j) => x === bytes[i + j])) {
      out += /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u.test(ch) ? ch : `\\u${cp.toString(16).padStart(4, '0')}`;
      i += width;
    } else {
      out += `\\x${b.toString(16).padStart(2, '0')}`;
      i += 1;
    }
  }
  return `${out}"`;
}
const isAlnum = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const isHex = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const unhex = (c) => (c <= 0x39 ? c - 0x30 : (c & 0xdf) - 0x41 + 10);
// Go's shouldEscape for the modes this leaf escapes or validates in.
function shouldEscape(c, mode) {
  if (isAlnum(c)) return false;
  if ((mode === HOST || mode === ZONE) && "!$&'()*+,;=:[]<>\"".includes(String.fromCharCode(c))) return false;
  if ('-_.~'.includes(String.fromCharCode(c))) return false;
  if ('$&+,/:;=?@'.includes(String.fromCharCode(c))) {
    if (mode === PATH) return c === 0x3f; // '?'
    if (mode === FRAGMENT) return false;
    return true;
  }
  if (mode === FRAGMENT && "!()*".includes(String.fromCharCode(c))) return false;
  return true;
}
class UrlError extends Error {}
// Go's unescape: the decoded bytes of `s` in `mode`, or a UrlError with Go's message.
function unescape(s, mode) {
  const bytes = utf8Bytes(s);
  const out = [];
  for (let i = 0; i < bytes.length;) {
    const c = bytes[i];
    if (c === 0x25) { // '%'
      if (i + 2 >= bytes.length || !isHex(bytes[i + 1]) || !isHex(bytes[i + 2])) {
        throw new UrlError(`invalid URL escape ${quoteBytes(bytes.slice(i, i + 3))}`);
      }
      const v = (unhex(bytes[i + 1]) << 4) | unhex(bytes[i + 2]);
      const pct25 = bytes[i + 1] === 0x32 && bytes[i + 2] === 0x35;
      if (mode === HOST && unhex(bytes[i + 1]) < 8 && !pct25) {
        throw new UrlError(`invalid URL escape ${quoteBytes(bytes.slice(i, i + 3))}`);
      }
      if (mode === ZONE && !pct25 && v !== 0x20 && shouldEscape(v, HOST)) {
        throw new UrlError(`invalid URL escape ${quoteBytes(bytes.slice(i, i + 3))}`);
      }
      out.push(v);
      i += 3;
    } else {
      if ((mode === HOST || mode === ZONE) && c < 0x80 && shouldEscape(c, mode)) {
        throw new UrlError(`invalid character ${quoteBytes([c])} in host name`);
      }
      out.push(c);
      i += 1;
    }
  }
  return out;
}
// Go's escape of decoded path bytes in encodePath mode, as text (all ASCII).
function escapePath(bytes) {
  const hex = '0123456789ABCDEF';
  let out = '';
  for (const c of bytes) {
    out += shouldEscape(c, PATH) ? `%${hex[c >> 4]}${hex[c & 15]}` : String.fromCharCode(c);
  }
  return out;
}
const validOptionalPort = (port) => port === '' || /^:[0-9]*$/.test(port);
// Go's parseHost: the decoded host text, or a UrlError.
function parseHost(host) {
  if (host.startsWith('[')) {
    const i = host.lastIndexOf(']');
    if (i < 0) throw new UrlError("missing ']' in host");
    const colonPort = host.slice(i + 1);
    if (!validOptionalPort(colonPort)) throw new UrlError(`invalid port ${quote(colonPort)} after host`);
    const zone = host.slice(0, i).indexOf('%25');
    if (zone >= 0) {
      const a = unescape(host.slice(0, zone), HOST);
      const b = unescape(host.slice(zone, i), ZONE);
      const c = unescape(host.slice(i), HOST);
      return utf8Text([...a, ...b, ...c]);
    }
  } else {
    const i = host.lastIndexOf(':');
    if (i !== -1 && !validOptionalPort(host.slice(i))) {
      throw new UrlError(`invalid port ${quote(host.slice(i))} after host`);
    }
  }
  return utf8Text(unescape(host, HOST));
}
function validUserinfo(s) {
  for (const ch of s) {
    if (!/^[A-Za-z0-9\-._:~!$&'()*+,;=%@]$/.test(ch)) return false;
  }
  return true;
}
// Go's parseAuthority: validates userinfo (its value is not reported) and answers the decoded host.
function parseAuthority(authority) {
  const i = authority.lastIndexOf('@');
  const host = parseHost(i < 0 ? authority : authority.slice(i + 1));
  if (i < 0) return host;
  const userinfo = authority.slice(0, i);
  if (!validUserinfo(userinfo)) throw new UrlError('net/url: invalid userinfo');
  const colon = userinfo.indexOf(':');
  if (colon < 0) unescape(userinfo, 'user');
  else { unescape(userinfo.slice(0, colon), 'user'); unescape(userinfo.slice(colon + 1), 'user'); }
  return host;
}
// Go's getScheme: [scheme, rest], scheme '' when there is none.
function getScheme(raw) {
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i];
    if (/[A-Za-z]/.test(c)) continue;
    if (/[0-9+\-.]/.test(c)) { if (i === 0) return ['', raw]; continue; }
    if (c === ':') {
      if (i === 0) throw new UrlError('missing protocol scheme');
      return [raw.slice(0, i), raw.slice(i + 1)];
    }
    return ['', raw];
  }
  return ['', raw];
}
// Go's parse of the part before '#': {scheme, host, path, rawPath, rawQuery} (path/rawPath decoded text, rawPath
// '' when the default encoding is the raw one), or a UrlError.
function parseMain(raw) {
  for (const ch of raw) {
    const cp = ch.codePointAt(0);
    if (cp < 0x20 || cp === 0x7f) throw new UrlError('net/url: invalid control character in URL');
  }
  const url = { scheme: '', host: '', path: '', rawPath: '', rawQuery: '' };
  if (raw === '*') { url.path = '*'; return url; }
  let rest;
  [url.scheme, rest] = getScheme(raw);
  url.scheme = url.scheme.toLowerCase();
  if (rest.endsWith('?') && rest.indexOf('?') === rest.length - 1) {
    rest = rest.slice(0, -1);
  } else {
    const q = rest.indexOf('?');
    if (q >= 0) {
      url.rawQuery = rest.slice(q + 1);
      rest = rest.slice(0, q);
    }
  }
  if (!rest.startsWith('/')) {
    if (url.scheme !== '') return url; // opaque: nothing more is reported
    const segment = rest.split('/')[0];
    if (segment.includes(':')) throw new UrlError('first path segment in URL cannot contain colon');
  }
  if ((url.scheme !== '' || !rest.startsWith('///')) && rest.startsWith('//')) {
    let authority = rest.slice(2);
    rest = '';
    const slash = authority.indexOf('/');
    if (slash >= 0) {
      rest = authority.slice(slash);
      authority = authority.slice(0, slash);
    }
    url.host = parseAuthority(authority);
  }
  const pathBytes = unescape(rest, PATH);
  url.path = utf8Text(pathBytes);
  if (escapePath(pathBytes) !== rest) url.rawPath = rest;
  return url;
}
// Go's url.Parse: parseMain plus the fragment, errors wrapped as `parse "<url>": <why>`.
function parseUrl(raw) {
  const hash = raw.indexOf('#');
  const main = hash < 0 ? raw : raw.slice(0, hash);
  const frag = hash < 0 ? '' : raw.slice(hash + 1);
  let url;
  try {
    url = parseMain(main);
  } catch (e) {
    if (e instanceof UrlError) throw new UrlError(`parse ${quote(main)}: ${e.message}`);
    throw e;
  }
  url.fragment = '';
  if (frag !== '') {
    try {
      url.fragment = utf8Text(unescape(frag, FRAGMENT));
    } catch (e) {
      if (e instanceof UrlError) throw new UrlError(`parse ${quote(raw)}: ${e.message}`);
      throw e;
    }
  }
  return url;
}
// Go's URL.Hostname and URL.Port over the decoded host.
function splitHostPort(host) {
  let name = host;
  let port = '';
  const colon = host.lastIndexOf(':');
  if (colon !== -1 && validOptionalPort(host.slice(colon))) {
    name = host.slice(0, colon);
    port = host.slice(colon + 1);
  }
  if (name.startsWith('[') && name.endsWith(']')) name = name.slice(1, -1);
  return [name, port];
}
defineBuiltin('uri.parse', {
  fn: ([x]) => {
    const s = operandOf('uri.parse', 1, x, 'string');
    let url;
    try {
      url = parseUrl(s);
    } catch (e) {
      if (e instanceof UrlError) throw builtinError('uri.parse', e.message);
      throw e;
    }
    const [hostname, port] = splitHostPort(url.host);
    const pairs = [];
    const put = (key, value) => { if (value !== '') pairs.push([key, value]); };
    put('scheme', url.scheme);
    put('hostname', hostname);
    put('port', port);
    if (url.path !== '') {
      pairs.push(['path', url.path]);
      pairs.push(['raw_path', url.rawPath === '' ? url.path : url.rawPath]);
    }
    put('raw_query', url.rawQuery);
    put('fragment', url.fragment);
    return objectOf(pairs);
  },
});
defineBuiltin('uri.is_valid', {
  fn: ([x]) => {
    if (typeof x !== 'string' || x === '') return false;
    try {
      parseUrl(x);
      return true;
    } catch (e) {
      if (e instanceof UrlError) return false;
      throw e;
    }
  },
});
