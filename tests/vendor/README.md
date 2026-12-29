# Local Three.js mirror for headless browser tests

These files are an unmodified copy of `three@0.180.0` used **only by the test harness** (`tests/harness.py` rewrites the served copy's import map to `/__vendor/...`). The production template `src/template.html` still points at jsDelivr.

- `three.module.js`, `three.core.js` — `npm/three@0.180.0/build/`
- `addons/controls/OrbitControls.js` — `npm/three@0.180.0/examples/jsm/controls/`

Why: on the cloud VM a cold jsDelivr fetch of ~2 MB took ~30 s and made cold browser contexts hit the 30 s `wait_for_function` / 60 s `goto` timeouts. Serving locally cut the s23–s29 suite from ~3 min with flakes to ~1 min with 56/56 passing.

License: MIT (Three.js, copyright Three.js Authors; headers retained in the files). Delete this directory to fall back to the CDN.
