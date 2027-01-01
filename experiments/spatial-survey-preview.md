# Frosthold local spatial survey viewer

A self-contained HTML **reader** for actual `frosthold-spatial-survey-v1` and static `frosthold-apartment-access-v1` JSON, not a simulator or site recommendation score. Requires the companion survey data-producer research commit before generating new native observations. Production UI, rules, assets and published site stay untouched. The generated HTML embeds all input fields losslessly; keep the multi-MB output outside Git.

## Run after both research commits are present

```sh
node build.mjs
D=experiments/.experiment-cache/spatial-survey
mkdir -p "$D"
node experiments/spatial-survey.mjs --seed=37 --size=22 --routes=all --out="$D/seed37-22.json" --csv="$D/seed37-22.csv"
node experiments/spatial-survey.mjs --seed=37 --size=36 --routes=all --out="$D/seed37-36.json" --csv="$D/seed37-36.csv"
node experiments/spatial-warehouse-scene.mjs --out="$D/seed77-warehouse-history.json"
node experiments/spatial-survey-preview.mjs "$D/seed37-22.json" "$D/seed37-36.json" "$D/seed77-warehouse-history.json" --out="$D/spatial-survey-preview.html"
node experiments/spatial-survey-preview-check.mjs "$D/spatial-survey-preview.html"
```

Open the HTML locally. No CDN, server, or installation needed. Output source labels describe the engine that produced each artifact. Do not pass obsolete input data as if generated from a newer production revision. Historical static-only 64 survey is separate: when the recorded `dd7d0e6/seed11-64.json` is available, use `node experiments/spatial-survey-preview.mjs "$D/dd7d0e6/seed11-64.json" --out="$D/forest-dd7-64-static.html"`. That stored map is unsupported-size experimental data, not a new production map; no route results were measured for it.

### Apartment access input (separate source in the same viewer)

```sh
node experiments/apartment-access-study.mjs --seed=11 --size=64 --out="$D/access-11.json"
node experiments/spatial-survey-preview.mjs "$D/seed37-22.json" experiments/fixtures/apartment-access-study.json "$D/access-11.json" --out="$D/mixed-preview.html"
node experiments/spatial-survey-preview-check.mjs "$D/mixed-preview.html"
```

Each study JSON is one seed; multiple studies and native surveys can be combined in any argument order, or opened separately. Choose **公寓入口对照实验** in the source selector when both kinds are present, then choose a seed, target population and entrance scenario. The canvas shows the reported building footprints, reachable resident/cargo entrances, blocked entrances (red crosses), existing roads and the modeled road segments. Click a footprint, entrance or road cell to inspect its records. An entrance outside the map is reported as unreachable in the summary and building detail rather than drawn at a guessed location. Choose residents or cargo to change line weights (people or trips, scaled consistently across scenarios for that seed and population). Floorspace and roads are grid cells, resident work is resident-steps, cargo work is trip-steps; a missing mean remains unknown. These are fixed-layout routing comparisons, not live trips, throughput, congestion, or net/economic evidence.

## UI interpretation

- Independent building, evidence (resource / accessibility and path / net operations) and single-metric selection; color labels are actual values with stated units, no blended score. Range is shared only across identical source head/tree/HTML, material/frontier contract, experimental-size and route mode, plus matching metric definition. Unevaluated numbers stay unknown, never zero.
- Terrain cells follow real row-major grid; candidate anchor world coordinate is separately shown, including selected versus canonical rotation, footprint outline, and the measured rotation group. Arrow keys or direct clicks select candidates. A route metric draws a line only from actual integer `gridPath`, not a guessed straight line. Unavailable route groups are unknown; explicit no-route results are unreachable. Absent candidates are illegal only in a complete legal-anchor survey, otherwise unmeasured.
- Key points and pair A/B tree-ID intersections/union/unique increments are displayed independently of any income claim. Forest seasonal quotas, mature tree counts and bounds are not annual income. Reasons, assumptions and exact source metadata remain inspectable as raw JSON.
- Warehouse is a **separate historical prototype sample**: map restoration head and historical route-evidence head are both shown. Six ideal route metrics are not actual measured labor; the three geometrical warehouse sites are not current-rule legality recommendations or paid operation. Yellow lot markers show the actual saved 16 wood batches, with overlapping counts. Each candidate's raw 16 lot paths and totals, lost routes, input costs, zero warehouse stock and unknown full-chain net benefit are visible. `null` path result in these recorded per-lot arrays means inaccessible, never zero seconds.

## Apartment layout evidence

The same builder accepts `frosthold-apartment-access-v1` alongside native survey inputs. Add one JSON per study seed, or create an apartment-only viewer by omitting the native inputs:

```sh
node build.mjs
node experiments/apartment-access-study.mjs --seed=11 --out=/tmp/apartment-11.json
node experiments/spatial-survey-preview.mjs experiments/fixtures/apartment-access-study.json /tmp/apartment-11.json --out=/tmp/apartment-study.html
node experiments/spatial-survey-preview-check.mjs /tmp/apartment-study.html
```

Select 公寓入口对照实验 when the document contains both source types, then change seed, population, entrance design and road weight units. The existing canvas shows actual planned parcels, declared entrances, blocked entrances and the traced route union; click a cell for its roles and raw values. Road widths are scaled across the three designs of the current seed and population. Resident weights and cargo trips are separate planning units, not forecasts of traffic or profitability. See the [study and assumptions](../docs/apartment-access-study.md).

## Actual input/output acceptance (not a browser visual test)

Latest forest observations from `a9f09d59cae6d8efdeae714d4b69e95292d6dc80`, seed 37, 22×22 / 36×36: 484 / 1296 grid cells; 373 / 1157 lumber and 359 / 1143 gather canonical rows. Saved-world warehouse background seed 77, 22×22 / t4320 / 32 people, restored source `a9f09d59`, historical route evidence `dd7d0e6` with 3 samples and 16 lots. Combined actual HTML 10,010,765 bytes, SHA256 `b8ff96b1f634213d3ecf24dea624a271ec71265c4aca559d7a00312511a8cfde` (external artifact). Exact JSON embedding roundtrip and script syntax passed; fake-DOM/canvas semantic smoke: 3 maps, 75 metric selections, 75 grouped canonical-rotation checks, 3 warehouse keypoint clicks. Independent arithmetic verified each of the three warehouse arrays and sums against the source baseline 237.572 ideal person-seconds, output 139.312 / 128.008 / 192.354, conditional savings 98.260 / 109.564 / 45.218, newly blocked central routes 0 / 3 / 2 with exact lot IDs, and all net-benefit fields null with explicit reasons. No net claim.

Historical `dd7d0e6` forest 22/36 separate file passed 68 metric selections and 68 canonical groups. Historical 64 separate static-only file (9,942,506 bytes) passed exact 4096 cell / 3901 lumber / 3880 gather rows, 34 metric selections and 34 grouped rotation checks; route metrics remain unknown. Current local Chromium executable was still absent, and cloud loopback browser isolation was previously demonstrated. No real visual browser test or FPS is claimed. The checker uses a mock DOM/canvas solely for UI control/data semantics; it does not generate data or verify pixels.
