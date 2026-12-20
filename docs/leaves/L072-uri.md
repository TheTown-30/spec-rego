# L072-uri: uri.parse, uri.is_valid

OPA's uri builtins (topdown/uri.go) wrap Go's net/url.Parse. This leaf is that parse, byte for byte, on the UTF-8
bytes of the input:

- the fragment is cut at the first `#` before anything else, so a control character in the fragment is allowed
  while one before it is `net/url: invalid control character in URL`;
- scheme (`[a-zA-Z][a-zA-Z0-9+.-]*`, lower-cased), then the query split, then opaque (a scheme and a rest not
  starting with `/`: nothing more is checked or reported), authority, and path;
- authority: userinfo's character set and %-escapes validated (its value is not reported), host %-escapes only
  for non-ASCII bytes (`%25` excepted), IPv6 zone escapes only for host-valid bytes, ports digits only;
- path and fragment %-decoded; `raw_path` is the raw encoding when it differs from the decoded path's default
  encoding, else the path itself;
- decoded components come back as text, invalid UTF-8 as U+FFFD, as OPA's JSON answer writes them.

`uri.parse` answers an object of the non-empty parts only: `scheme`, `hostname`, `port`, `path`, `raw_path`,
`raw_query`, `fragment`. A non-string operand is eval_type_error; a parse failure is eval_builtin_error with Go's
message, `uri.parse: parse "<url>": <why>`. `uri.is_valid` answers false for a non-string and for `""`, else
whether the parse succeeds.

Tests: `node --test test/L072-uri.js`. Expected outcomes and messages follow OPA v1.23.0 and Go's net/url.
