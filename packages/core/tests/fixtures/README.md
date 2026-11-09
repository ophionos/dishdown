# Test fixtures

Every parser and writer fixture set needs a CRLF case. 26 of the 67 real corpus
recipes use CRLF line endings, and a regex that works on LF can fail on CRLF:
`.` never matches `\r`, and `$` without the `m` flag means the end of input.

`.gitattributes` marks this folder `-text`, so git keeps the bytes exactly as
written. Write CRLF fixtures with explicit `\r\n` bytes and check them with
`od -c`. `crlf-sample.md` and its test in `tests/index.test.ts` guard that rule.
