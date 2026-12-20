// L072-uri: uri.parse, uri.is_valid. Expected outcomes are OPA v1.23.0's (Go net/url.Parse).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const valueOf = (expr, input) => {
  const out = rego({ query: `x := ${expr}`, input });
  const m = /^\[\{"bindings":\{"x":(.*)\},"expressions":/.exec(out);
  return m === null ? undefined : m[1];
};
const is = (expr, expected, input) => assert.equal(valueOf(expr, input), expected, expr);
const fails = (expr, code, message, input) => {
  assert.throws(() => rego({ query: `x := ${expr}`, input, strict: true }), (err) => {
    assert.equal(err.code, code, expr);
    assert.equal(err.message, message, expr);
    return true;
  });
};

test('parse: full and partial urls', () => {
  is('uri.parse("https://user:pw@example.com:8080/a/b?q=1#top")',
    '{"fragment":"top","hostname":"example.com","path":"/a/b","port":"8080","raw_path":"/a/b","raw_query":"q=1","scheme":"https"}');
  is('uri.parse("")', '{}');
  is('uri.parse("mailto:user@example.com")', '{"scheme":"mailto"}');
  is('uri.parse("HTTP://EXAMPLE.COM/Path")',
    '{"hostname":"EXAMPLE.COM","path":"/Path","raw_path":"/Path","scheme":"http"}');
  is('uri.parse("//example.com/x")', '{"hostname":"example.com","path":"/x","raw_path":"/x"}');
  is('uri.parse("/just/a/path?x=1")', '{"path":"/just/a/path","raw_path":"/just/a/path","raw_query":"x=1"}');
  is('uri.parse("*")', '{"path":"*","raw_path":"*"}');
});

test('parse: escapes and raw_path', () => {
  is('uri.parse("https://example.com/a%2fb")',
    '{"hostname":"example.com","path":"/a/b","raw_path":"/a%2fb","scheme":"https"}');
  is('uri.parse("https://example.com/a%21b")',
    '{"hostname":"example.com","path":"/a!b","raw_path":"/a!b","scheme":"https"}');
  is('uri.parse("https://example.com/%e4%b8%ad")',
    '{"hostname":"example.com","path":"/中","raw_path":"/%e4%b8%ad","scheme":"https"}');
  is('uri.parse("https://example.com/#a%20b")',
    '{"fragment":"a b","hostname":"example.com","path":"/","raw_path":"/","scheme":"https"}');
});

test('parse: hosts, zones and ports', () => {
  is('uri.parse("http://[fe80::1%25en0]:80/x")',
    '{"hostname":"fe80::1%en0","path":"/x","port":"80","raw_path":"/x","scheme":"http"}');
  is('uri.parse("http://example.com:/x")',
    '{"hostname":"example.com","path":"/x","raw_path":"/x","scheme":"http"}');
  is('uri.parse("http://foo]bar/")',
    '{"hostname":"foo]bar","path":"/","raw_path":"/","scheme":"http"}');
});

test('is_valid', () => {
  is('uri.is_valid("https://example.com/path?q=1")', 'true');
  is('uri.is_valid("")', 'false');
  is('uri.is_valid("http://[invalid")', 'false');
  is('uri.is_valid("http://exa%6dple.com/")', 'false');
  is('uri.is_valid(input)', 'false', '42');
  is('uri.is_valid("mailto:user@example.com")', 'true');
  is('uri.is_valid("/relative/path")', 'true');
});

test('parse errors carry Go messages', () => {
  fails('uri.parse("http://exa%6dple.com/")', 'eval_builtin_error',
    'uri.parse: parse "http://exa%6dple.com/": invalid URL escape "%6d"');
  fails('uri.parse("http://a<b@example.com/")', 'eval_builtin_error',
    'uri.parse: parse "http://a<b@example.com/": net/url: invalid userinfo');
  fails('uri.parse("https://example.com/%zz")', 'eval_builtin_error',
    'uri.parse: parse "https://example.com/%zz": invalid URL escape "%zz"');
  fails('uri.parse("https://example.com/%2")', 'eval_builtin_error',
    'uri.parse: parse "https://example.com/%2": invalid URL escape "%2"');
  fails('uri.parse(":noscheme")', 'eval_builtin_error',
    'uri.parse: parse ":noscheme": missing protocol scheme');
  fails('uri.parse("cache_object:foo/bar")', 'eval_builtin_error',
    'uri.parse: parse "cache_object:foo/bar": first path segment in URL cannot contain colon');
  fails('uri.parse(input)', 'eval_type_error',
    'uri.parse: operand 1 must be string but got number', '42');
});
