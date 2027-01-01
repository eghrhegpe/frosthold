# 64×64 actual browser probe: environment blocked before render

Attempted with Frosthold main `a4dc738a30cb36eaa73dffa9228f2bb3ed84a73a`, tree `d5aa9cefe2bdee17365cac4801a5753cfd91e79e`, built game SHA256 `b1e6f16f1b348509a627ca843ad5c29525938a31b2bd7c6e57467f975a7c8464`.

## Reproduction

```sh
node build.mjs
python experiments/map64-browser-probe.py --out /tmp/frosthold-map64-browser
```

The script copies the official built game for the 22×22 control and a 64×64 candidate. It replaces only `WORLD_MAX_SIZE=36` with `64` in the latter copy, plus identical test-only read-only timing/projection hooks and initial paused playback in both. It uses the existing `tests/harness.py` real Chromium/Playwright launch, local vendored Three.js 0.180.0 and 1280×800 DPR=1, not DOM/Three stubs. It does not alter `src`, material/economic/placement rules or grant resources. Formal supported dimensions remain 18–36.

Planned browser gates (not passed): real WebGL renderer identification; initial map generation and first-ready wall time; actual `requestAnimationFrame` interval median/p95 and approximate FPS at paused view and running simulation (not the game's clamped-dt FPS label); optional CDP/performance heap; actual mouse orbit/wheel and visible gather selection/commit; the same seed11 five-person, t0 free camp, t20 three legal reachable clearing cells, real 1,800 ticks to t90; actual food/wood delivery; native save+reload identity, dimensions, quantity and progress checks; screenshots for boot, preview, operated world and reload. Artifact directory is external to Git. The script must pass in a real compatible browser before any of these gates can be claimed.

## Separate observed blockers

1. **Local Playwright:** Python Playwright is installed. `/usr/bin/chromium` is a shell wrapper, not a usable browser installation. It invokes `/usr/lib/chromium/chromium`; `/usr/lib/chromium` points to `/opt/codex/browsers/chromium`, which does not exist. Playwright's reported executable path `/home/agent/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome` also does not exist. The existing harness tried ANGLE SwiftShader, SwiftShader WebGL and disable-GPU launch variants; each exited 127 (`exec: /usr/lib/chromium/chromium: not found`), before navigation/WebGL creation. These are environment failures, not game startup or rendering measurements.
2. **Cloud browser fallback:** The two locally served isolated pages and vendored assets were left only on loopback, separate localhost ports 8765/8766 to avoid shared save origin. A cloud browser attached through the assistant actually navigated to the 64 URL; it returned `net::ERR_CONNECTION_REFUSED`. Separate command-environment loopback checks also refused connection. Ports were closed after the attempt. No public exposure or browser installation/download was performed.

**Result:** zero verified game frames or screenshots, zero browser FPS/heap/camera/placement/save data. No fabricated browser evidence and no inference about 64×64 browser/mobile support. Previous 64×64 headless simulation measurements remain separate (`map-scale-headless-results.md`) and cannot substitute for this browser test. The experiment script is syntax-checked only; its actual browser flow remains unvalidated.
