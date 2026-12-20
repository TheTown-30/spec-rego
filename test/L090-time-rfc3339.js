// L090-time-rfc3339: time.parse_rfc3339_ns and civilOf. Expected outcomes are OPA v1.23.0's (Go's
// time.Parse(time.RFC3339Nano, s) and its *time.ParseError messages).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { civilOf } from '../src/builtins/time-rfc3339.js';
import { rego } from '../src/index.js';

const valueOf = (expr, input) => {
  const out = rego({ query: `x := ${expr}`, input });
  const m = /^\[\{"bindings":\{"x":(.*)\},"expressions":/.exec(out);
  return m === null ? undefined : m[1];
};
const is = (text, expected) =>
  assert.equal(valueOf(`time.parse_rfc3339_ns(${JSON.stringify(text)})`), expected, text);
const fails = (text, message) => {
  assert.throws(
    () => rego({ query: `x := time.parse_rfc3339_ns(${JSON.stringify(text)})`, strict: true }),
    (err) => {
      assert.equal(err.code, 'eval_builtin_error', text);
      assert.equal(err.message, `time.parse_rfc3339_ns: ${message}`, text);
      return true;
    },
  );
};
const LAYOUT = '"2006-01-02T15:04:05.999999999Z07:00"';

test('the int64 nanosecond range, both ends', () => {
  is('1677-09-21T00:12:43.145224192-00:00', '-9223372036854775808');
  is('2262-04-11T23:47:16.854775807-00:00', '9223372036854775807');
  is('1970-01-01T00:00:00-00:00', '0');
  fails('1677-09-21T00:12:43.145224191-00:00', 'time outside of valid range');
  fails('2262-04-11T23:47:16.854775808-00:00', 'time outside of valid range');
  fails('0001-01-01T00:00:00Z', 'time outside of valid range');
  fails('9999-12-31T23:59:59Z', 'time outside of valid range');
});

test('offsets and fractions', () => {
  is('2017-06-02T19:00:00-07:00', '1496455200000000000');
  is('2024-02-29T12:00:00.123456789Z', '1709208000123456789');
  is('2026-01-01T00:00:00.1234567891Z', '1767225600123456789'); // truncated past nanoseconds
  is('2026-01-01T00:00:00,5Z', '1767225600500000000'); // Go's layout parser takes a comma
  is('2026-01-01T0:00:00Z', '1767225600000000000'); // and a one-digit hour
  is('2026-01-01T00:00:00+24:00', '1767139200000000000'); // offset hour 24, minute 60 stand
  is('2026-01-01T00:00:00+00:60', '1767222000000000000');
});

test('leap years', () => {
  is('2000-02-29T00:00:00Z', '951782400000000000');
  fails('1900-02-29T00:00:00Z', 'parsing time "1900-02-29T00:00:00Z": day out of range');
  fails('2023-02-29T12:00:00Z', 'parsing time "2023-02-29T12:00:00Z": day out of range');
});

test('range errors in Go words', () => {
  fails('2026-13-01T00:00:00Z', 'parsing time "2026-13-01T00:00:00Z": month out of range');
  fails('2026-01-32T00:00:00Z', 'parsing time "2026-01-32T00:00:00Z": day out of range');
  fails('2026-01-01T24:00:00Z', 'parsing time "2026-01-01T24:00:00Z": hour out of range');
  fails('2026-01-01T00:60:00Z', 'parsing time "2026-01-01T00:60:00Z": minute out of range');
  fails('2016-12-31T23:59:60Z', 'parsing time "2016-12-31T23:59:60Z": second out of range');
  fails('2026-01-01T00:00:00+25:00', 'parsing time "2026-01-01T00:00:00+25:00": time zone offset hour out of range');
  fails('2026-01-01T00:00:00+00:61', 'parsing time "2026-01-01T00:00:00+00:61": time zone offset minute out of range');
});

test('shape errors in Go words', () => {
  fails('', `parsing time "" as ${LAYOUT}: cannot parse "" as "2006"`);
  fails('2026-01-01t00:00:00z', `parsing time "2026-01-01t00:00:00z" as ${LAYOUT}: cannot parse "t00:00:00z" as "T"`);
  fails('2026-01-01T00:00:00', `parsing time "2026-01-01T00:00:00" as ${LAYOUT}: cannot parse "" as "Z07:00"`);
  fails('2026-01-01T00:00:00Zjunk', 'parsing time "2026-01-01T00:00:00Zjunk": extra text: "junk"');
});

test('a non-string operand is a type error', () => {
  assert.throws(
    () => rego({ query: 'x := time.parse_rfc3339_ns(input)', input: '42', strict: true }),
    (err) => err.code === 'eval_type_error'
      && err.message === 'time.parse_rfc3339_ns: operand 1 must be string but got number',
  );
});

test('civilOf', () => {
  assert.deepEqual(civilOf(0n), {
    year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, nanos: 0, weekday: 4, yday: 1,
  });
  assert.deepEqual(civilOf(-1n), {
    year: 1969, month: 12, day: 31, hour: 23, minute: 59, second: 59, nanos: 999999999, weekday: 3, yday: 365,
  });
  assert.deepEqual(civilOf(9223372036854775807n), {
    year: 2262, month: 4, day: 11, hour: 23, minute: 47, second: 16, nanos: 854775807, weekday: 5, yday: 101,
  });
  assert.deepEqual(civilOf(-9223372036854775808n), {
    year: 1677, month: 9, day: 21, hour: 0, minute: 12, second: 43, nanos: 145224192, weekday: 2, yday: 264,
  });
  assert.equal(civilOf(1709164800000000000n).yday, 60); // 2024-02-29
});
