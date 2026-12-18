# token-economy-har

[Русская версия](README.ru.md)

Token-efficient HAR parsing on Node.js without npm dependencies. Use it to summarize network requests, find slow responses, errors, the largest resources and duplicates, compare two captures and scrub secrets — without opening a multi-megabyte `.har` in context and without parsing its JSON by hand.

## Requirements

- **Node.js 18 or newer.**
- **No npm dependencies:** the directory works as a whole copy, `npm install` is not needed. `har.js` sits next to this README; `salvage.js` recovers broken files.
- **Input:** a `.har` file (`--file path` or `--file=path`); without `-f`/`--file`, or with `-f -`, the HAR is read from stdin. Entry indexes start at **0** and are the same in every command.

## Install

Copy the `token-economy-har` folder into the agent's skills directory. The entry point is `har.js` next to `SKILL.md`:

```powershell
node "<SKILL_DIR>\har.js" info -f "capture.har"
node "<SKILL_DIR>\har.js" slow -f "capture.har" --top 10 --min 500 --json
node "<SKILL_DIR>\har.js" entry 42 -f "capture.har" --body 2k --json
```

The order for a new capture: `info`, then `slow` or `errors`, then `content` and `dup`.

## What it does

| Command | Result |
|---|---|
| `info` | Number of requests and pages; body sizes; p50/p95/p99/max; statuses, methods, domains, MIME |
| `slow --top 10 --min 500` | Slowest requests; `blocked/dns/connect/ssl/send/wait/receive` in ms. Without `--min` the threshold is 0 |
| `errors` | HTTP >= 400, missing response, status 0, `_error`, timeouts and explicitly empty responses |
| `domains --sort size` | Sizes and total time per domain. Sort by `size` (by known uncompressed volume, default), `count`, `time`; `--top N` |
| `content` | Content categories, transferred and uncompressed size; `--by-mime` groups by MIME |
| `dup --strategy exact` | Identical URLs; `norm` removes noise and the filename hash; `hash` compares recorded response bodies |
| `search <regex> --limit 30` | A JavaScript regex over URL, method and status, case-sensitive, no flags. Does not search bodies |
| `entry N` | Request/response headers, metadata and phases. `--body 2k` additionally shows capped bodies |
| `waterfall --top 20` | The requests with the earliest starts, their offsets and durations over the recording interval |
| `diff a.har b.har` | Appeared/missing URLs, growth of average time/size and the change in request count |
| `redact -o clean.har` | A valid HAR without standard secrets; the original size figures are kept |

All commands support `--json`; `--pretty` formats JSON only together with `--json`. `--compact` is opt-in together with `--json` — read `references/compact-output.md` before use or decoding.

## Recovering a broken HAR

Strict `har.js` commands fail with a broken-HAR error (exit 2) on truncated or damaged files. A separate entry point next to `har.js` recovers them:

```powershell
node "<SKILL_DIR>\salvage.js" -f "broken.har" -o "fixed.har" --dump-dir "pieces"
node "<SKILL_DIR>\salvage.js" -f "broken.har" --dry-run --json
```

- `-o` writes a valid HAR that opens in browser DevTools and is parsed by the regular `har.js` commands; the destination must not exist. Without `-o` — report only; without `-f` or with `-f -` — stdin. `--limit N` bounds the `items` list (default 30); `--pretty` works only together with `--json`; there is no `--compact`.
- `--dump-dir DIR` (must not exist) dumps the broken pieces separately: `broken-NNNN.json` — unrepairable fragments byte for byte, `repaired-NNNN.json` — original raw fragments of repaired records and glued chunks, `manifest.json` — the map: source index, byte offset, size, cause, strategy. Pieces are exact for valid UTF-8 sources; without a dump dir the pieces are reachable via offsets in the report.
- Repair strategies per chunk: bare `NaN`/`Infinity`/`undefined` are replaced with null; a truncated tail is completed (closing strings and brackets, cutting dangling literals and commas) or trimmed by the last commas; a glued chunk is re-split string-aware and blind by `},{` boundaries. Repaired entries get only the missing mandatory HAR fields and an `_salvage` marker; intact entries are copied byte for byte. Values repaired to null are not replaced with zeros.
- The `log` metadata is restored from the document prefix and suffix (including `pages` and root keys); otherwise `version: "1.2"` and a salvage creator are synthesized.
- The `--json` report carries `recovered` (entries/asIs/repaired/broken/resplitRecovered), `log`, `trailing`, `items` with the source index, byte offset, size, strategy and an error without body fragments, plus `total/shown/omitted/truncated`; the hard 200-line/8 KiB cap applies. Text mode is a short summary. `--dry-run` analyzes without writing (incompatible with `--dump-dir`).
- Exit codes: **0** — at least one record recovered; **1** — the file is already valid (nothing written) or no records could be recovered (a valid skeleton is written); **2** — bad arguments, a read/write error or an existing destination.
- Limitations: encoding damage is not repaired; an odd quote count can glue the neighboring record into the broken piece — re-splitting saves the tail via `},{` but is not guaranteed; indexes in the fixed file differ from the source — map them via `sourceIndex`/`offset` in the report and manifest.

## Output limits

- A hard cap of 200 lines and 8 KiB applies to every command, including help; a large `--limit` does not lift it. `--limit N` bounds the number of data items (default 30; `info` 5 domains and MIME, `slow/domains` 10, `waterfall` 20; together with `--top` the smaller value applies).
- Bodies are absent from the output of every command by default. `entry N --body 2k` shows a capped body (`k/m` mean 1024/1048576 bytes, UTF-8 boundaries are kept); check `truncated`.
- JSON lists carry `total`, `shown`, `omitted`, `items`, `truncated`; JSON is never cut mid-item. `truncated: true` can mean a field was cut even with `omitted: 0`.
- Any `truncated:true` (including a field/body cut) forbids treating the output as complete.
- For files **over 200 MiB** `--stream` turns on automatically; stdin is always streamed.

## Notes

- Never open a multi-megabyte HAR with a file-reading tool and never parse its JSON by hand: even a single `response.content.text` line can span megabytes.
- `search` and `entry` do not mask secrets: URLs/query, headers and explicitly requested bodies can contain tokens and cookies. A limited output and `--compact` are not scrubbing; to hand output over, first build a cleaned HAR and analyze it.
- Before passing a HAR or its output to other people/agents, before `redact` or judging anonymity, read `references/redact.md`: automatic scrubbing does not guarantee removal of all personal data.
- Exit codes: **0** — there is data, **1** — no matching records/changes, **2** — bad arguments, a read/write error or a broken HAR. Diagnostics go to stderr; with `--json` the diagnostic message is JSON too.
- For tests/benchmark read `references/testing.md` and get the user's permission; use only your own synthetic HAR without cookies/tokens.
