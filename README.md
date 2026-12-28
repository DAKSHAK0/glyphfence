# GlyphFence · Locale Layout CI

GlyphFence checks explicit layout rules on rendered components and gives you a screenshot for each case.

Run two layout assertions against local checkout components in headless Chromium.
The Hindi confirmation button must fit its text. In the Arabic shipping row,
the label must sit to the right of the arrow. Both defects are synthetic.

## Quickstart

Use Linux x86-64, Node.js 24 and npm. Run from the repository root. Setup needs network access for npm and Playwright.

```sh
npm ci --include=dev
npx playwright install chromium --only-shell
npm run check
```

The [narrow checkout demo](#catch-a-narrow-checkout-regression) uses Preact,
a development dependency. `--include=dev` installs it even when
`NODE_ENV=production`. The basic check can pass without Preact.

On a minimal Ubuntu runner missing Chromium libraries, replace the install
line with `npx playwright install --with-deps chromium --only-shell` (requires
privileges to install system packages). Noto fonts come from the locked
Fontsource dependencies. No application server or API key is required.

Expect exit 0 and these line prefixes, followed by measurements and PNG paths.

```text
PASS confirm hi no horizontal clipping
PASS shipping ar direction=rtl, start is right of end
```

To inject both regressions, run the following separately. **Exit 1 is expected.**

```sh
npm run check -- --css sample/regression.css --out evidence/broken
```

```text
FAIL confirm hi horizontal clipping
FAIL shipping ar direction=rtl, start must be right of end
```

Compare `evidence/report.json` with `evidence/broken/report.json`.
Each array entry includes component, locale, check, status, reason and
a relative screenshot filename or `null` if unavailable. Open case-1.png for Hindi and
case-2.png for Arabic in each directory. Reusing an output directory overwrites
matching files. Exit 2 signals an input or runtime error. If inspection of a
visible component throws (for example, a hidden LTR marker), the checker
captures its screenshot and stops. The partial report keeps earlier cases
and ends with an `ERROR` row including the reason and, by default, the selector. Later cases
were not checked. Setup or report-write failures can leave no current
report, so use a fresh directory for each run.

## Compare releases in one minute

**GlyphFence compares saved component checks by locale and viewport, so you can
see which release introduced clipping without reopening a browser.**

After quickstart setup, run these commands from the repository root. The
Preact checkout keeps the same strings. The second run narrows the Hindi
button only on small screens. The shell checks both expected exit codes.

```sh
out=$(mktemp -d)
npm run --silent check -- --config sample/checkout.json --widths 360,320 --out "$out/before"
rc=0
npm run --silent check -- --config sample/checkout.json --widths 360,320 --css sample/checkout-narrow.css --out "$out/after" || rc=$?
test "$rc" -eq 1
rc=0
npm run --silent compare -- "$out/before/report.json" "$out/after/report.json" > "$out/changes.json" || rc=$?
test "$rc" -eq 1
cat "$out/changes.json"
```

Expect one `newly-clipped` result for `confirm` in `hi` at 320 × 640 and three
`unchanged` results. The 360px button still fits. Swap the paths to see
`fixed` for that same 320px case (exit 0).

For saved runs, copy each `report.json` with its matching `glyphfence-run.json`
into a separate directory. Run `node compare.mjs before/report.json after/report.json`
offline with Node 24. It reads only those four JSON files and prints a sorted
JSON array without local paths, screenshots or diagnostic text.

- Exit 0 means no new failures. Existing failures can remain `unchanged`.
  Only a matched `FAIL` → `PASS` is `fixed`.
- Exit 1 flags a `PASS` → `FAIL` transition. A horizontal clipping check
  reports `newly-clipped`. An RTL check reports `newly-failing`.
- Exit 2 takes precedence. A missing case is `not-comparable`. A partial
  run or an `ERROR` makes every observed case `not-comparable`. Unusable
  files, missing run markers, stale reports and duplicate keys produce a
  diagnostic on stderr and no JSON.

Use the same element names and check settings in both releases. The key is
component name, locale, check and viewport (360 × 640 when omitted). Rows
can move. Compare trusted, finished runs and keep each pair together.
The checker cannot verify that files copied from different runs belong together.

### Detect a changed selector across releases

Set `"trackSelector": true` on the same component in both case files.
For example, use this entry in the starter's `components` array.

```json
{ "name": "confirm", "selector": "#confirm", "locale": "hi", "check": "clip", "trackSelector": true }
```

The CLI and Action add `selectorFingerprint` to that row in `report.json`.
It is a SHA-256 digest of the exact configured selector string. It uses no
rendered text or HTML. Tracked error rows omit the raw selector. Keep using
synthetic data because selectors can be guessable and screenshots show the page.

- Different fingerprints give `not-comparable` with `selector-mismatch` (exit 2).
- A fingerprint on just one side gives `selector-unverified` (exit 2).
  Regenerate both reports with tracking enabled to establish a baseline.
- Tracking defaults to off. When neither row has a fingerprint the original
  comparison rules apply. A legacy `fixed` verdict cannot establish selector continuity.

Even a spelling change to an equivalent selector counts as a mismatch.
The digest cannot authenticate a report or tell whether an unchanged
selector now matches a different DOM element.

Run `node --test --test-name-pattern="tracked selectors" compare.test.mjs`
to reproduce the distinction. Switching from a clipped submit button to a
cancel button is incomparable. Widening the original submit button is a fix.

[DocuSign Pangaea](https://github.com/docusign/pangaea/tree/main/packages/playwright-plugin)
documents Playwright audits, thresholds and per-page artifacts. Here the
release decision uses a change in a specific component’s recorded outcome.

### Identify current reports in a reused output directory

After parsing arguments, the CLI writes `glyphfence-run.json` in the output
directory before reading the config or launching Chromium. Check its
`exitCode` and read only files listed in `reports`. Use the screenshot
references in those reports. Files left by a previous run can still exist.

| Status | Meaning |
| --- | --- |
| `running` | The run started and has no final result yet. |
| `complete` | All cases ran. Exit 0 means clean and exit 1 means layout failures. |
| `partial` | Exit 2 with some current reports. Checks may be missing. |
| `error` | Exit 2 with no current reports. Ignore earlier results. |

To reproduce a setup failure locally, run the starter and then point the
checker at a missing config. The second command exits 2.

```sh
out=$(mktemp -d)
npm run --silent check -- --config sample/starter/cases.json --reporter grouped --out "$out"
npm run --silent check -- --config "$out/missing.json" --reporter grouped --out "$out"
```

The second run leaves the earlier JSON and PNG files intact.
`$out/glyphfence-run.json` now contains `{"status":"error","exitCode":2,"reports":[]}`.

Use a separate output directory per job or attempt. Never rely on a prior
marker if argument parsing, output initialization or Action installation
failed before the checker could update it. Concurrent writers must use
different directories.

## Try the standalone starter

Copy [sample/starter](sample/starter) into a caller repository as
`fixtures/` for the [Action example](#use-the-action-in-another-repository).
It contains just HTML, a JSON config and optional regression CSS. The page
uses system fonts and needs no app packages, build step or server. It
reserves a fixed label width so the overflow check works even if the
installed fonts differ. Glyph availability can affect the screenshots.

For a local run after quickstart setup, run this from the GlyphFence root.
All six checks pass (exit 0).

```sh
npm run --silent check -- --config sample/starter/cases.json --widths 360,320,280 --reporter grouped --out evidence/starter-clean
```

Inject the synthetic breakpoints (exit 1). The Hindi button narrows at
340px and below. The Arabic shipping row reverses at 300px and below.

```sh
npm run --silent check -- --config sample/starter/cases.json --widths 360,320,280 --reporter grouped --css sample/starter/narrow.css --out evidence/starter
```

```text
360x640 PASS 2 FAIL 0 ERROR 0
320x640 PASS 1 FAIL 1 ERROR 0
  FAIL case-1 case-1-320px.png
280x640 PASS 0 FAIL 2 ERROR 0
  FAIL case-1 case-1-280px.png
  FAIL case-2 case-2-280px.png
```

`evidence/starter/viewports.json` lists groups in requested order, including
clean widths. Each has a viewport, pass count, failures and inspection errors.
Entries link case IDs to configured component names, locales, checks and PNG
filenames. The summary logs only dimensions, counts, generated IDs and filenames.
Screenshots can contain page text. Keep them private when appropriate.

`complete` means all cases ran, even if some failed. A visible component
inspection error gives a partial summary with `complete: false` and exit 2.
Always check the exit code and use a fresh folder because setup or report-write
errors can leave no current summary.

### Keep completed results after a screenshot failure

If Chromium cannot capture a component or save its PNG, the checker stops
with exit 2. Completed rows and screenshots remain available. The affected
row in `report.json` has `status: "ERROR"`, `stage: "screenshot"` and
`screenshot: null`. Its reason includes the capture error and the original
inspection result. The grouped summary marks the run incomplete and lists
unexecuted cases. NDJSON keeps only earlier completed layout failures.

To reproduce a write failure, reserve the second PNG path as a directory
in a fresh temporary folder. The first case should pass and save its PNG.

```sh
out=$(mktemp -d)
mkdir "$out/case-2.png"
npm run --silent check -- --config sample/starter/cases.json --reporter grouped --out "$out"
```

The last command exits 2. Open `$out/report.json` and `$out/viewports.json`
to check the partial results. The regression suite also exercises an unstable
component that times out before Chromium can capture the image.

### Keep completed results after a lookup timeout

From the repository root, hide the second starter component at narrow widths.
This synthetic run waits five seconds for it at 320px and exits 2.

```sh
npm run --silent check -- --config sample/starter/cases.json --css sample/lookup-timeout.css --widths 360,320,280 --reporter grouped --out evidence/timeout
```

In `report.json`, both 360px passes and the 320px confirmation pass retain
their screenshots. The 320px shipping lookup ends with `ERROR` and
`"screenshot": null`. The error's `unexecuted` list identifies any remaining
cases at that width and all cases at later widths by viewport and case ID.
Here both 280px cases were skipped. They contribute no passes or failures.

In `viewports.json`, the 320px group has one pass and one error, and
`complete` is false. The error carries the same `unexecuted` list.
A lookup error takes precedence over earlier layout failures for the exit
code. The NDJSON reporter still emits only actual layout failures.
To verify this with the composite Action, select **Verify partial evidence
after a synthetic lookup timeout** in the manual workflow. The workflow
expects the probe step to fail and then checks its saved evidence. The default text reporter and
`report.json` format are unchanged.

## Before and after in a Preact checkout

After quickstart setup, open [the checkout](sample/checkout.html) locally
or run the checks below. The page uses the locked Preact development
dependency to render a checkout component from props. No build or server
is required. This is a synthetic display, with no payment flow.

```sh
npm run --silent check -- --config sample/checkout.json --out evidence/checkout/clean
```

Both checks pass (exit 0). Now change only CSS. The next command exits 1.

```sh
npm run --silent check -- --config sample/checkout.json --css sample/checkout-regression.css --reporter ndjson --out evidence/checkout/broken
```

Compare the matching PNGs under `evidence/checkout/clean` and
`evidence/checkout/broken`. The strings stay identical at 360 × 640 CSS pixels.

| Screenshot | Reported location | CSS regression |
| --- | --- | --- |
| `case-1.png` | `#confirm` | A 104px button cuts off the Hindi confirmation |
| `case-2.png` | `#contact > :nth-child(2)` | The phone groups reorder inside the Arabic delivery row while the label stays on the right |

The second location identifies the nested phone element. Use it with
`document.querySelector()` on the same rendered page. The detailed
measurements and reasons are in `evidence/checkout/broken/report.json`.

[DocuSign Pangaea](https://github.com/docusign/pangaea#readme) also documents
RTL and overflow analysis with Playwright. This example shows how to specify
a component rule directly in GlyphFence, including the intended order
of characters inside a marked phone field.

### Catch a narrow checkout regression

After quickstart setup, check the unmodified Preact checkout at both widths.
All four cases should pass (exit 0).

```sh
npm run --silent check -- --config sample/checkout.json --widths 360,320 --out evidence/intact
```

Now apply a synthetic CSS override that shrinks the Hindi button only at
widths up to 340px. At the default 360 × 640, both components still pass (exit 0).

```sh
npm run --silent check -- --config sample/checkout.json --css sample/checkout-narrow.css --out evidence/wide
```

Now run the same fixture at both widths. Expect exit 1.

```sh
npm run --silent check -- --config sample/checkout.json --css sample/checkout-narrow.css --widths 360,320 --out evidence/widths
```

| Width | Hindi confirmation | Arabic contact |
| --- | --- | --- |
| 360px | PASS · `case-1-360px.png` | PASS · `case-2-360px.png` |
| 320px | FAIL · `case-1-320px.png` | PASS · `case-2-320px.png` |

Compare `evidence/intact/case-1-320px.png` with `evidence/widths/case-1-320px.png`.
The same Hindi label fits before the override and is clipped inside a 104px
button afterward. If the demo exits 2 with a local script warning, check
that `node_modules/preact/dist/preact.umd.js` exists. Rerun
`npm ci --include=dev` from the repository root if it is missing. A failed
script request is a diagnostic clue and may be unrelated to the timeout.

Open `evidence/widths/report.json` for all four measurements. With explicit
widths each row includes `viewport`, and screenshots include the width.
Add `--reporter ndjson` to emit just the failure with `caseId` set to
`case-1` and `viewport.width` set to 320. Use both fields to identify a result.

Pass `--widths` once with 1–8 distinct integers from 240 to 3840 CSS pixels,
comma-separated without spaces. Each width starts a fresh page in the order
given. Height stays at 640px. Layout failures allow later widths to run and
produce exit 1 overall. An input or runtime error stops the run with exit 2.
Omitting the option keeps the original single viewport and filenames.

### Collect layout failures as NDJSON

The default reporter is `text`. To collect just the failed cases, run this
example from the repo root after setup. The first command exits 1 as expected.

```sh
npm run --silent check -- --reporter ndjson --css sample/regression.css --out evidence/ci
```

The checker prints two JSON lines and saves the same lines in
`evidence/ci/failures.ndjson`. The first line is

```json
{"caseId":"case-1","component":"confirm","locale":"hi","check":"clip","status":"FAIL","location":"#confirm","viewport":{"width":360,"height":640},"screenshot":"case-1.png"}
```

`caseId` follows the one-based position in the original config, including
passing cases. The viewport is in CSS pixels. Component and locale come
from config. The stream omits page text, arbitrary locator strings, reasons and local paths.
`location` is a CSS path verified against the current document. It uses
a simple ID from the case config or a structural path from `:root`.
For nested LTR failures it points to the first reordered marker, then
the first clipped marker if none reordered. Otherwise it identifies the
component. The path may change if the DOM changes. It is omitted when
the element cannot be addressed from the document, such as inside a shadow root.
Use the screenshot filename to find the detailed entry in `report.json`.
Screenshots can show page content. Share only `failures.ndjson` if the rest
of the evidence is sensitive.

Omit `--css sample/regression.css` for a clean run (exit 0, empty stdout
and empty NDJSON file). Keep `--silent` to suppress npm banners. Always
check the exit code. Input or runtime errors go to stderr and exit 2,
so the stream can be empty or partial even if the check did not finish.
Use a fresh output directory and avoid redirecting stdout to the file
the checker writes.

Run `npm test` to exercise the CLI with controls, both failures, a single RTL
failure and a missing config. An independent caller test also checks clean and broken
HTML through the Action shell entry point without injecting CSS. The suite expects the failing exit codes and
checks the JSON and PNG signatures.

## Mixed-direction phone number

A global direction reset can reorder the digits in an Arabic contact row
while the label and number stay in place. In the broken screenshot,
the groups read `0123 7946 20 44+` from left to right. Run these separately. The first
exits 0 and the second exits 1. Compare the two `case-1.png` files.

```sh
npm run check -- --config sample/phone.json --out evidence/phone
npm run check -- --config sample/phone.json --css sample/phone-regression.css --out evidence/reordered
```

Inside an `rtl` component, mark a number like
`<bdi data-end data-ltr dir="ltr">+44 20 7946 0123</bdi>`.
For each optional `data-ltr` descendant, GlyphFence checks that non-space
characters advance to the right on one line using browser text ranges.
Keep the marker visible. By default, use a single printable ASCII text node with at least two non-space characters.
This narrow check assumes distinct character positions. Avoid ligatures,
nested markup and transformed text. The order check alone can pass even
when the end of the number is cut off.

### Arabic-Indic and Persian phone digits

On an `rtl` case, enable only the digit ranges your phone display needs.

| Boolean option | Additional digits |
| --- | --- |
| `"allowArabicIndicDigits": true` | Arabic-Indic ٠–٩ (U+0660–U+0669) |
| `"allowExtendedArabicIndicDigits": true` | Extended Arabic-Indic ۰–۹ (U+06F0–U+06F9), used in Persian |

Both options default to false. Each range can mix with ASCII digits.
Enable both for a token containing both ranges. For tokens with non-ASCII
digits, use at least two digits, an optional leading `+` and single ASCII
spaces between groups. ASCII-only markers keep their usual rules.
Disabled ranges, unsupported characters and bidi controls give `ERROR` (exit 2).

The sample requires the groups to appear left to right in source order.
It uses `<bdo data-end data-ltr dir="ltr">+44 ٢٠ ٧٩٤٦ ٠١٢٣</bdo>` to
enforce that specific layout. Plain LTR isolation can still reorder spaced
Arabic-Indic groups. Choose this check only when source order is intended.
It measures character positions in Chromium. It does no OCR and cannot
verify glyph shapes, phone validity or accessibility.

```sh
# European, Arabic-Indic, mixed and Persian digits pass (exit 0)
npm run check -- --config sample/digits.json --out evidence/digits/control
# Remove the override and set RTL direction. All four fail (exit 1)
npm run check -- --config sample/digits.json --css sample/digits-regression.css --out evidence/digits/reordered
```

### Check horizontal clipping on marked fields

The phone sample opts in with `"checkLtrClipping": true` on its `rtl` case.
Compare the clean phone screenshot above with this synthetic failure (exit 1).

```sh
npm run check -- --config sample/phone.json --css sample/phone-clipped.css --out evidence/clipped
```

The 80px field preserves character order but hides the final digits.
The report identifies each clipped marker by index and lists its content
width, box width and overflow mode. GlyphFence compares `scrollWidth` to
`clientWidth` on each marked element whose own computed `overflow-x` is
`hidden` or `clip`. Visible overflow passes. Omit the flag or set it to
`false` to keep the original behavior.

This direct check can flag intentional ellipses. It checks only existing
markers, so use a count when a marker is required.

### Check a wrapper around a marked field

Set `"checkLtrAncestorClipping": true` on an `rtl` case to check wrappers.
This works without `checkLtrClipping`. The phone sample enables both options.
A direct clipping failure takes precedence for that marker. In this example the number fits its own box, but its 80px parent
hides the last digits. Expect exit 1 and an `ancestor clipping` reason.

```sh
npm run check -- --config sample/phone.json --css sample/phone-wrapper.css --out evidence/wrapper
```

For a visible control, change only `hidden` to `visible` in a copy of the CSS
and pass that file to `--css`. The number now extends outside its wrapper
without being clipped. Expect exit 0.

GlyphFence compares the text range with horizontal client edges up to and
including the selected component. It checks `overflow-x: hidden` and
`clip` with zero clip margin, allowing 1px for rounding. Use ordinary
in-flow, untransformed boxes. The check skips inline wrappers and stops
at absolute or fixed positioning. It does not cover clipping outside the
component, vertical overflow, overlays, glyph ink or arbitrary transforms.
It does not read pixels or verify the number. Invisible markers remain
fixture errors. Omit the option to retain the earlier behavior.

### Tell horizontal scrolling from clipping

The screenshot can look identical for `overflow-x: auto` and `hidden`.
Run the nested scroll example with the same opt-in ancestor check.

```sh
npm run check -- --config sample/phone.json --css sample/phone-scroll.css --out evidence/scrollable
```

Expect exit 0 and a `horizontal scroll range` note. The 80px scroll window
fits inside a 150px container, even though the phone text is wider than
both. Change `auto` to `hidden` in a copy of this CSS and rerun with the
copy. Expect exit 1 for clipping by the 80px wrapper.

For `auto` or `scroll` wrappers, GlyphFence reports a positive horizontal
scroll range when marked text extends beyond the window. It checks only
the currently exposed portion against outer clipping boxes. A range
describes browser geometry. The checker does not scroll the inner wrapper
to reveal digits or test whether interaction handlers allow scrolling.
Playwright may scroll the page to capture the component. A range cannot
guarantee every digit is reachable, and scripts can scroll a `hidden` wrapper.

### Compare keyboard behavior at the same scroll range

A layout `PASS` with a scroll range says nothing about keyboard access.
The report marks keyboard interaction as untested. To try the separate
Chromium experiment on the sample, run

```sh
node --test sample/phone-keyboard.test.mjs
```

Two copies of the same RTL row sit between Before and After buttons.
Only the scroll wrapper's `tabindex` differs. With `0`, two Tab presses land
on the phone and five Right Arrow presses scroll it to the end. With `-1`,
focus skips to After and the phone stays at the start. The test prints
the focused element, scroll range and offsets. Pixel values can vary.
This demonstrates one key sequence in the fixture. The Action sends no
keys to your page and makes no accessibility determination.

### Require a marker count

To catch a removed marker, set `"expectedLtrCount": 1` on the `rtl` component
in your JSON config, as in [the phone sample](sample/phone.json). The CLI
and Action both check the exact number of `data-ltr` descendants in that row.
For example, in a scratch checkout remove just `data-ltr` from the number
in `sample/phone.html` and rerun the phone command without CSS. It exits 1
with a screenshot and a reason showing expected and actual counts. Extra markers
also fail. The count cannot detect a marker
moved to another element in the same row.

Omit the field to check only markers present, as before. Use a nonnegative
safe integer (zero requires no markers). Invalid values or use on a `clip`
case produce an input error (exit 2).

### Keep a marker in its intended row

One contact component can contain both a phone number and a reference.
Moving `data-ltr` to the reference keeps the total at one. To catch this,
add `"expectedLtrRow": "phone"` alongside `"expectedLtrCount": 1` on the
`rtl` case. Give the wrappers inside the component stable names.

```html
<div data-ltr-row="phone"><bdi data-ltr dir="ltr">+44 20</bdi></div>
<div data-ltr-row="reference"><bdi dir="ltr">AB-123</bdi></div>
```

The name must match exactly one descendant wrapper. At least one marker
must exist, and every marker must have that wrapper as its nearest named
ancestor. A mismatch exits 1 with a reason and component screenshot.
The optional row name is a literal string, independent of translated text.
Omit it for components with markers in multiple rows. A blank name or
a required row paired with a zero count is an input error (exit 2).

## Use the Action in another repository

Start with the three [starter files](sample/starter) under `fixtures/`, or
commit your own static page, fonts and `fixtures/cases.json`. Save this as `.github/workflows/locale.yml` in the
calling repository. For repeatable runs, replace `main` with a reviewed full
commit SHA.

```yaml
name: Check localized components
on: workflow_dispatch
permissions:
  contents: read
jobs:
  layout:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: DAKSHAK0/glyphfence@main
        with:
          config: fixtures/cases.json
          out: evidence/${{ github.run_id }}-${{ github.run_attempt }}
          widths: "360,320,280"
          reporter: grouped
          # css: fixtures/narrow.css
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: layout-evidence
          path: evidence/${{ github.run_id }}-${{ github.run_attempt }}/
          if-no-files-found: error
          retention-days: 7
```

The Action installs Node 24, its own dependencies in a temporary directory
and Chromium with system dependencies on Ubuntu. It leaves the caller's
node_modules alone. Install any dependencies required by your page yourself
before this step. The starter works as copied. Other bundled examples need
their own `npm ci --include=dev` for Fontsource or Preact.

Uncomment `css: fixtures/narrow.css` to reproduce the starter failures.
The step fails as intended. Open `viewports.json` in the uploaded artifact.

The output and upload paths use the same run ID and attempt number to
keep earlier runs out of the artifact, even if setup fails. Check
`glyphfence-run.json` before consuming the uploaded reports.

Set `reporter: ndjson` to collect `failures.ndjson` in the artifact.
Read that file directly because Action logs also include setup output.

The three path inputs resolve from the caller's checkout. `config` is required,
`css` defaults to no override and `out` defaults to `evidence`. Use a fresh
output folder containing only files intended for upload. The shell passes
through the checker's exit code (0 clean, 1 layout failures, 2 invalid input
or runtime error). Both nonzero codes fail the step. The upload step runs
even on failure. Inspection errors can produce a partial report as described above.
Dependency installation errors fail before the checker runs.

## Run this repository's demo

Once the files are in a repository on its default branch, select **Actions →
GlyphFence → Run workflow**. The manual workflow tests the CLI and runs
the clean controls. It also verifies the starter’s expected failure groups
and saves them under `starter/` in the artifact. Select **Inject both sample defects** to also run the
deliberate failures and turn the job red. Download the **locale-layout**
artifact for the evidence, retained for seven days. No push or PR trigger
is enabled. Use trusted fixtures and synthetic data only. The HTML can execute
scripts and screenshots may be visible to people with repository access.

## Adapt a static fixture

Copy `sample/cases.json` and point `base_url` to an HTML file relative to
that config. Each component needs a name, a unique CSS selector, a locale
matching the element's explicit lang attribute and one check. Use visible
elements with nonempty text. Run `npm run check -- --config path/to/cases.json`.
The optional CSS and output paths are relative to the working directory.

- `clip` flags scrollWidth greater than clientWidth when horizontal overflow
  is hidden or clipped. It can flag intentional truncation or overflowing
  descendants. It misses vertical clipping, ink outside glyph bounds and
  clipping by an ancestor.
- `rtl` requires computed RTL direction and one visible descendant each with
  `data-start` and `data-end`. The start box must be entirely to the right
  of the end box. This assumes a horizontal, single-row layout.

The viewport defaults to 360 × 640 CSS pixels. Use static local assets.
HTTP(S) requests are blocked in the page. There is no application readiness
hook, screenshot baseline, glyph validation or translation assessment.

## Attribution

This independent adapter follows the selector and optional regression CSS
pattern in [Akshar CI's checkout example](https://github.com/DAKSHAK0/Akshar-CI/tree/main/examples/checkout).
It uses a small JSON contract and runs independently of the Akshar CLI.
See NOTICE for the upstream MIT notice and LICENSE for this project's MIT
terms. The Noto fonts are installed separately under SIL OFL 1.1.
