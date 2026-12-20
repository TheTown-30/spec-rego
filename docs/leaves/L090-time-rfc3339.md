# L090-time-rfc3339

`time.parse_rfc3339_ns` as OPA v1.23.0 has it: Go's `time.Parse(time.RFC3339Nano, s)`, answered as Unix
nanoseconds, with a result outside the int64 range refused as `time outside of valid range`.

Go's parser is two parsers. The strict RFC 3339 fast path takes the canonical shape; everything else falls
through to the generic layout parser for `2006-01-02T15:04:05.999999999Z07:00`, which is more lenient and
whose `*time.ParseError` messages are the ones reported. So this leaf is the generic parser for that one
layout, with Go's messages letter for letter:

- a one-digit hour stands (`15` is not fixed-width), as do a comma before the fraction and a fraction of
  any length, truncated past nanoseconds;
- the zone is `Z` or a sign and `hh:mm`, the offset hour may be 24 and the minute 60, no more
  (`time zone offset hour/minute out of range`);
- month, hour, minute and second are range-checked where they are read, the day last, after the whole
  text is consumed, against the month and year (`day out of range` for 2023-02-29); a leap second
  (`23:59:60`) is `second out of range`;
- lowercase `t`/`z` and a space separator do not stand: `cannot parse "t..." as "T"`;
- error text quotes with Go's time `quote`: printable ASCII kept, `"` and `\` escaped, every other byte
  of the UTF-8 text as `\xNN`.

Day counts are exact bigint arithmetic on the proleptic Gregorian calendar (Hinnant's civil algorithms),
so the int64 ends land exactly: `1677-09-21T00:12:43.145224192-00:00` is the minimum and
`2262-04-11T23:47:16.854775807-00:00` the maximum, one nanosecond past either refused.

`civilOf(ns)` is the shared export for the time leaves below: the UTC civil time
`{year, month, day, hour, minute, second, nanos, weekday, yday}` of the bigint nanoseconds `ns`, with
Go's weekday numbering (Sunday is 0) and a 1-based day of year.
