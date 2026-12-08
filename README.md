# CutFile Preflight

A free, remote MCP server (Streamable HTTP) that checks SVG cut files for Cricut Design Space and ZIP packages for Etsy digital downloads, so sellers and crafters catch problems before uploading.

- **Endpoint:** `https://cutfile-preflight.vercel.app/mcp` (no auth, no API key)
- **Website:** https://cutfile-preflight.vercel.app
- **Tools** (all read-only): `check_cut_file`, `check_digital_package`, `get_cut_specs`
- **Registry name:** `app.vercel.cutfile-preflight/cutfile-preflight`
- **License:** MIT

## What it checks
- `check_cut_file`: an SVG (public URL, text or base64) against Cricut Design Space's documented upload rules (5,000-path limit, live text, clipping paths, gradient/pattern fills, embedded or linked images) plus common cut-file problems (outline-only strokes, open paths, tiny specks, hidden shapes). Notes that Silhouette Studio Basic cannot open SVG.
- `check_digital_package`: a ZIP (public URL or base64) or a planned file list against Etsy's digital-listing rules. It reads the ZIP directory without extracting, flags junk files, nested or encrypted archives and unusual compression, and can check the SVGs inside.
- `get_cut_specs`: every rule with its source URL and the date it was checked.

## Glama listing
[![CutFile Preflight MCP connector](https://glama.ai/mcp/connectors/app.vercel.cutfile-preflight/cutfile-preflight/badges/score.svg)](https://glama.ai/mcp/connectors/app.vercel.cutfile-preflight/cutfile-preflight)

Browse the tools, check the quality score and try the server online in MCP Inspector: https://glama.ai/mcp/connectors/app.vercel.cutfile-preflight/cutfile-preflight

## Connect
- **Claude:** Settings, Connectors, Add custom connector, paste the endpoint URL.
- **Claude Code:** `claude mcp add --transport http cutfile-preflight https://cutfile-preflight.vercel.app/mcp`
- **Cursor / VS Code:** add to `mcp.json` (also provided in this repo's `.mcp.json`):
  ```json
  { "mcpServers": { "cutfile-preflight": { "url": "https://cutfile-preflight.vercel.app/mcp" } } }
  ```
- **ChatGPT:** Settings, Apps & Connectors, Advanced, Developer mode, Create, paste the URL (no authentication).

Results are measured checks against published rules, not a guarantee that a platform will accept a file.

## Develop
`npm install`, `npm test` (node:test), `node scripts/verify-live.mjs [baseUrl]` for a live smoke test. Deploys as Vercel serverless functions with no framework.

## Layout
- `api/mcp.js`: HTTP handler. Takes POST JSON-RPC, is stateless and returns JSON. GET returns server info; an SSE GET returns 405. Request bodies are capped at about 4.4 MB.
- `api/stats.js`: anonymous usage counts (`/stats?days=7`).
- `api/go.js`: `/go/<id>` outbound links from `lib/affiliates.js`. Each returns 404 until a URL is configured, and clicks are counted by id.
- `lib/svg.js`: SVG scanner with no XML library. It doesn't expand entities and refuses DOCTYPE entity declarations. It handles shape counts, unsupported items, path-data parsing for open subpaths and specks, and inherited fill/stroke (including CSS classes).
- `lib/zip.js`: reads the ZIP central directory (ZIP64 supported) without extracting. Optional in-memory inflate of single entries, capped at 15 MB of output.
- `lib/package.js`: Etsy digital-listing checks.
- `lib/specs.js`: every rule, with its source URL and the date it was checked.
- `lib/fetch.js`: safe public-URL fetch. Allows http(s) only, refuses private and internal IPs on every redirect, enforces a byte cap while streaming, and times out after 20 s.
- `test/`: node:test suite (`npm test`). Uses real-world SVGs from the W3C SVG samples and Simple Icons, generated edge cases, and ZIPs built with Python's zipfile.

## Usage tracking
Counts only these events, per UTC day:
- `init:<client>`
- `tool:<name>:ok|error`
- `result:<tool>:pass|warn|fail`
- `flag:<check-id>`
- `click:<link-id>`

Each MCP request writes one small JSON blob to a private Vercel Blob store (`BLOB_READ_WRITE_TOKEN`). Finished days are rolled up when `/stats` is read. No IPs, URLs, file names or file contents are stored.

`node scripts/stats.mjs 7` prints a weekly summary.

## Affiliate slot
`lib/affiliates.js` holds empty entries for Creative Fabrica (`AFFILIATE_CREATIVE_FABRICA_URL`), Cricut (`AFFILIATE_CRICUT_URL`) and xTool (`AFFILIATE_XTOOL_URL`), plus the sister-tool link to POD Preflight. Set an affiliate env var in Vercel and redeploy to enable `/go/<id>`. All three CutFile tools (`check_cut_file`, `check_digital_package`, `get_cut_specs`) are cut/file checks, so a configured partner is listed at the end of their successful results, after a disclosure line (also in `structuredContent.affiliate_links`); any tool not in that list gets no links. The sister-tool link is never added to results. Clicks are counted as `click:<id>` in `/stats` (`byClick`); HEAD requests are not counted.
