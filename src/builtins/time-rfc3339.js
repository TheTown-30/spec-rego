// L090-time-rfc3339: time.parse_rfc3339_ns in UTC. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0 parses with Go's time.Parse(time.RFC3339Nano, s) and answers the Unix nanoseconds, refusing a
// result outside the int64 range with `time outside of valid range`. Go's parser is two parsers: a strict
// RFC 3339 fast path, and behind it the generic layout parser for "2006-01-02T15:04:05.999999999Z07:00",
// which is more lenient (a one-digit hour, a comma before the fraction, a zone offset past 23:59) and whose
// *time.ParseError messages are the ones reported. This file is the generic parser for that one layout, with
// Go's messages letter for letter, over a proleptic Gregorian calendar of exact bigint day counts.
//
// civilOf(ns) is the shared export for the time leaves below: the UTC civil time of the nanoseconds `ns`.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const NAME = 'time.parse_rfc3339_ns';
const LAYOUT = '2006-01-02T15:04:05.999999999Z07:00';
const DAY_NS = 86400n * 1000000000n;
const MIN_NS = -(2n ** 63n);
const MAX_NS = 2n ** 63n - 1n;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const isLeap = (year) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
const daysIn = (year, month) => (month === 2 && isLeap(year) ? 29 : MONTH_DAYS[month - 1]);

// Days from 1970-01-01 to year-month-day (Howard Hinnant's days_from_civil), exact for any year.
function daysFromCivil(year, month, day) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = month > 2 ? month - 3 : month + 9;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return BigInt(era * 146097 + doe - 719468);
}

// The civil date of `days` days after 1970-01-01 (Hinnant's civil_from_days), all bigint.
function civilFromDays(days) {
  const z = days + 719468n;
  const era = z >= 0n ? z / 146097n : (z - 146096n) / 146097n;
  const doe = z - era * 146097n;
  const yoe = (doe - doe / 1460n + doe / 36524n - doe / 146096n) / 365n;
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n);
  const mp = (5n * doy + 2n) / 153n;
  const day = doy - (153n * mp + 2n) / 5n + 1n;
  const month = mp < 10n ? mp + 3n : mp - 9n;
  const year = yoe + era * 400n + (month <= 2n ? 1n : 0n);
  return { year: Number(year), month: Number(month), day: Number(day) };
}

/**
 * civilOf(ns): the UTC civil time {year, month, day, hour, minute, second, nanos, weekday, yday} of the
 * nanoseconds `ns` (a bigint). weekday is Go's: Sunday is 0. yday is the day of the year, from 1.
 */
export function civilOf(ns) {
  const days = ns >= 0n ? ns / DAY_NS : -((-ns + DAY_NS - 1n) / DAY_NS);
  let rest = ns - days * DAY_NS;
  const { year, month, day } = civilFromDays(days);
  const hour = Number(rest / 3600000000000n);
  rest %= 3600000000000n;
  const minute = Number(rest / 60000000000n);
  rest %= 60000000000n;
  const second = Number(rest / 1000000000n);
  const nanos = Number(rest % 1000000000n);
  const weekday = Number(((days % 7n) + 11n) % 7n); // 1970-01-01 was a Thursday (4).
  let yday = day;
  for (let m = 1; m < month; m++) yday += daysIn(year, m);
  return { year, month, day, hour, minute, second, nanos, weekday, yday };
}

// Go's time quote (format.go): printable ASCII kept, '"' and '\' escaped, every other byte of the
// UTF-8 text written as \xNN -- control characters and all non-ASCII alike.
function quote(text) {
  let out = '"';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code >= 0x20 && code < 0x80) {
      out += ch === '"' || ch === '\\' ? `\\${ch}` : ch;
      continue;
    }
    const bytes = code < 0x800 ? [0xc0 | (code >> 6), 0x80 | (code & 0x3f)]
      : code < 0x10000 ? [0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)]
        : [0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f)];
    const raw = code < 0x80 ? [code] : bytes;
    for (const b of raw) out += `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return `${out}"`;
}

// A *time.ParseError of the generic parser, as OPA reports it: eval_builtin_error `<name>: <message>`.
const cannotParse = (value, rest, elem) =>
  builtinError(NAME, `parsing time ${quote(value)} as ${quote(LAYOUT)}: cannot parse ${quote(rest)} as ${quote(elem)}`);
const rangeError = (value, what) => builtinError(NAME, `parsing time ${quote(value)}: ${what} out of range`);

const isDigitAt = (text, i) => text[i] >= '0' && text[i] <= '9';

// Go's getnum: one or two digits, exactly two when `fixed`; null when the text does not start so.
function getnum(text, fixed) {
  if (!isDigitAt(text, 0)) return null;
  if (!isDigitAt(text, 1)) return fixed ? null : { n: Number(text[0]), rest: text.slice(1) };
  return { n: Number(text.slice(0, 2)), rest: text.slice(2) };
}

// One field of the layout: its number and the rest, or throws cannotParse for `elem`.
function field(value, rest, elem, fixed = true) {
  const got = getnum(rest, fixed);
  if (got === null) throw cannotParse(value, rest, elem);
  return got;
}

// One literal of the layout ('-', 'T', ':'): the rest after it, or throws cannotParse for it.
function literal(value, rest, ch) {
  if (rest[0] !== ch) throw cannotParse(value, rest, ch);
  return rest.slice(1);
}

// The fractional second Go's ".999999999" reads: '.' or ',' and digits, truncated past nanoseconds, and
// optional altogether. Returns [nanos, rest].
function fraction(rest) {
  if ((rest[0] !== '.' && rest[0] !== ',') || !isDigitAt(rest, 1)) return [0, rest];
  let end = 1;
  while (isDigitAt(rest, end)) end++;
  const digits = rest.slice(1, end);
  return [Number(digits.slice(0, 9).padEnd(9, '0')), rest.slice(end)];
}

// The zone Go's "Z07:00" reads: 'Z', or a sign and hh:mm. The offset hour may be 24 and the minute 60,
// no more; a range refusal outranks a bad sign, as in Go. Returns [offsetSeconds, rest].
function zone(value, rest) {
  if (rest[0] === 'Z') return [0, rest.slice(1)];
  if (rest.length < 6 || rest[3] !== ':') throw cannotParse(value, rest, 'Z07:00');
  const hour = getnum(rest.slice(1, 3), true);
  const minute = hour === null ? null : getnum(rest.slice(4, 6), true);
  if (hour !== null && hour.n > 24) throw rangeError(value, 'time zone offset hour');
  if (minute !== null && minute.n > 60) throw rangeError(value, 'time zone offset minute');
  if (minute === null || (rest[0] !== '+' && rest[0] !== '-')) throw cannotParse(value, rest, 'Z07:00');
  const sign = rest[0] === '-' ? -1 : 1;
  return [sign * (hour.n * 60 + minute.n) * 60, rest.slice(6)];
}

// The date and clock fields, in layout order, each range-checked where Go checks it. The day is checked
// last, against the month and year read. Returns the fields and the rest after the seconds.
function dateTime(value) {
  let rest = value;
  if (![0, 1, 2, 3].every((i) => isDigitAt(rest, i))) throw cannotParse(value, rest, '2006');
  const year = Number(rest.slice(0, 4));
  rest = literal(value, rest.slice(4), '-');
  const month = field(value, rest, '01');
  if (month.n < 1 || month.n > 12) throw rangeError(value, 'month');
  rest = literal(value, month.rest, '-');
  const day = field(value, rest, '02');
  rest = literal(value, day.rest, 'T');
  const hour = field(value, rest, '15', false);
  if (hour.n > 23) throw rangeError(value, 'hour');
  rest = literal(value, hour.rest, ':');
  const minute = field(value, rest, '04');
  if (minute.n > 59) throw rangeError(value, 'minute');
  rest = literal(value, minute.rest, ':');
  const second = field(value, rest, '05');
  if (second.n > 59) throw rangeError(value, 'second');
  const fields = { year, month: month.n, day: day.n, hour: hour.n, minute: minute.n, second: second.n };
  return [fields, second.rest];
}

// time.Parse(time.RFC3339Nano, text) as Unix nanoseconds, with Go's errors and OPA's range refusal.
function parseRFC3339(text) {
  const [f, afterSeconds] = dateTime(text);
  const [nanos, afterFraction] = fraction(afterSeconds);
  const [offset, rest] = zone(text, afterFraction);
  if (rest !== '') throw builtinError(NAME, `parsing time ${quote(text)}: extra text: ${quote(rest)}`);
  if (f.day < 1 || f.day > daysIn(f.year, f.month)) throw rangeError(text, 'day');
  const days = daysFromCivil(f.year, f.month, f.day);
  const seconds = days * 86400n + BigInt(f.hour * 3600 + f.minute * 60 + f.second - offset);
  const ns = seconds * 1000000000n + BigInt(nanos);
  if (ns < MIN_NS || ns > MAX_NS) throw builtinError(NAME, 'time outside of valid range');
  return ns;
}

defineBuiltin(NAME, {
  fn: ([text]) => num(parseRFC3339(operandOf(NAME, 1, text, 'string'))),
});
