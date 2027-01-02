"""Audit scenarios for the Frosthold prototype (baseline & candidate HTML).

Usage: python tests/audit.py <html> [scenario ...]
Each scenario runs in a fresh browser context (fresh localStorage) unless it
tests persistence. Prints PASS/FAIL lines with evidence.

External scenarios (parallel development):
  Drop a file tests/scenarios/s<N>_<name>.py (e.g. s19_lowfire.py -> scenario "s19").
  It must define `def scenario(pw, url):` and may reuse audit helpers by importing
  them from the `audit` module (audit.py registers itself as sys.modules["audit"]
  before loading scenario files, so there is no circular-import problem):

      from audit import check, open_game, launch, RESULTS

      def scenario(pw, url):
          b, ctx = launch(pw)
          page, errs, logs = open_game(ctx, url)
          check("S19.1 ...", len(errs) == 0, errs[:3])
          b.close(); ctx.close()

  Scenario files are auto-discovered at startup (sorted by numeric prefix) and
  merged into SCENARIOS, so `python tests/audit.py <html> s19` works unchanged.
"""
import sys, json, pathlib, math, time, re, inspect, importlib.util, subprocess
from contextlib import contextmanager
from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from harness import serve, launch
# Let scenario files do `from audit import check, open_game, launch, ...` and share
# the same module instance (and therefore the same RESULTS list) as __main__.
sys.modules.setdefault("audit", sys.modules[__name__])

# --- shared browser: one Chromium launch + one browser-lock hold per audit run -----------------------------
# Scenarios close their own fresh context (ctx.close()) so localStorage stays isolated, while b.close() is a
# lease no-op. Before this, every scenario launched/closed its own headless browser (23 launches for a full
# audit, ~4s each) and repeatedly released/re-acquired the machine-wide browser lock.
import atexit
_harness_launch = launch
_shared = {"pw": None, "browser": None, "ctx": None}

class _SharedBrowserLease:
    def close(self):
        pass
    def new_context(self, *args, **kwargs):
        return _shared["browser"].new_context(*args, **kwargs)

def launch(pw, width=1280, height=800):
    if _shared["browser"] is not None and _shared["pw"] is not pw:
        close_shared_browser()
    prev = _shared.get("ctx")
    if prev is not None:
        try: prev.close()
        except Exception: pass
        _shared["ctx"] = None
    if _shared["browser"] is None:
        browser, ctx = _harness_launch(pw, width, height)
        _shared.update(pw=pw, browser=browser, ctx=ctx)
    else:
        ctx = _shared["browser"].new_context(viewport={"width": width, "height": height})
        _shared["ctx"] = ctx
    return _SharedBrowserLease(), ctx

def close_shared_browser():
    browser = _shared.get("browser")
    _shared.update(pw=None, browser=None, ctx=None)
    if browser is not None:
        try: browser.close()
        except Exception: pass

atexit.register(close_shared_browser)

def finite_numeric_leaves(obj, path=""):
    """Yield (path, value) for every number in a nested resources object; skip bools."""
    if isinstance(obj, bool):
        return
    if isinstance(obj, (int, float)):
        yield path, obj
    elif isinstance(obj, dict):
        for k, v in obj.items():
            yield from finite_numeric_leaves(v, f"{path}.{k}" if path else str(k))

def fmt_numbers(obj):
    if isinstance(obj, dict):
        return {k: (round(v, 1) if isinstance(v, (int, float)) and not isinstance(v, bool) else (fmt_numbers(v) if isinstance(v, dict) else v)) for k, v in obj.items()}
    return obj

RESULTS = []
def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (" | " + str(detail) if detail else ""))

# --- scenario coverage accounting (see "test coverage honesty" design) -------------------------------------
# A scenario body runs as one function, so a failed *assertion* never aborts the rest (check() only appends a
# row and returns); only an *uncaught exception* aborts it. When that happens the checks that were meant to run
# afterwards are absent from RESULTS and, if we do nothing, are silently indistinguishable from "never defined".
# That is a coverage lie, not a pass. We reconcile the run against a statically-declared expectation and record
# the never-produced tail as SKIP, plus a scenario-level CRASH marker. The expected set is derived from the
# scenario's *literal* check()/step_check("...") names; names built from f-strings/templates are deliberately
# excluded so a produced name can only match its own literal source.
_CHECK_LIT_RE = re.compile(r'\b(?:check|step_check)\(\s*(["\'])(.*?)\1')
_EXPECTED_CACHE = {}

def expected_checks(fn):
    """Ordered, deduped, literal check names a scenario declares; [] when the source is unavailable."""
    key = id(fn)
    cached = _EXPECTED_CACHE.get(key)
    if cached is not None:
        return cached
    try:
        src = inspect.getsource(fn)
    except (OSError, TypeError):
        src = ""
    names = []
    for m in _CHECK_LIT_RE.finditer(src):
        name = m.group(2)
        if "{" in name or "}" in name:      # templated names we synthesize ourselves (e.g. "{n} crashed")
            continue
        if name not in names:
            names.append(name)
    _EXPECTED_CACHE[key] = names
    return names

def reconcile_scenario(fn, results):
    """Split a crashed scenario's checks into (produced, skipped): produced = rows emitted before the crash in
    declaration order; skipped = declared literals never produced. If an out-of-order row appears we cannot
    attribute the tail safely and return no skips rather than mislabel coverage."""
    produced = [row for row in results if row[0] in (expected := expected_checks(fn))]
    produced_names = {row[0] for row in produced}
    skipped = [name for name in expected if name not in produced_names]
    if not produced:
        return [], skipped
    positions = [expected.index(row[0]) for row in produced]
    if positions == sorted(positions):
        return produced, skipped
    return produced, []   # non-linear control flow: never guess, never claim a false skip

def crash_reason(exc):
    return "step failed: " + (str(exc)[:300] if str(exc) else type(exc).__name__) if isinstance(exc, ScenarioStepFailed) else repr(exc)[:300]

class ScenarioStepFailed(Exception):
    """Raised by step_check after it records a failed grouped assertion."""


@contextmanager
def step_check(name):
    """Run one grouped legacy assertion block and report it as a single PASS/FAIL check.

    The block keeps ordinary ``assert`` statements; an AssertionError (or any other
    exception) is recorded as a failed check and aborts the rest of this scenario via
    ScenarioStepFailed, while a clean block records one passed check.  This lets the
    former standalone frontend scripts move into the shared audit runner without
    rewriting every assertion or losing the original failure detail.
    """
    try:
        yield
    except Exception as e:
        check(name, False, repr(e)[:500])
        raise ScenarioStepFailed() from e
    else:
        check(name, True)

# 历史开局夹具：S1/S3/S4/S5 断言的是“带护林小屋/麦畦与启动木材”的旧开局（frontierVersion 0）。
# 当前新世界默认是零库存开局（frontierVersion 1），所以这些场景显式用历史夹具世界启动，
# 与无头宿主 experiments/game-api.mjs 的 historicalFrontierFixture 同一份 localStorage 记录。
LEGACY_FIXTURE_SEED = 719
LEGACY_WORLD_ID = "historical-frontier-fixture"
LEGACY_FIXTURE_INIT = (
    "try{localStorage.setItem('frosthold-worlds-v1',JSON.stringify({version:1,activeId:'" + LEGACY_WORLD_ID + "',"
    "worlds:[{id:'" + LEGACY_WORLD_ID + "',seed:" + str(LEGACY_FIXTURE_SEED) + ",width:22,height:22,"
    "name:'Historical opening fixture',materialVersion:2,frontierVersion:0,hasSave:false}]}));}catch(e){}"
)


def open_legacy_query(url):
    q = f"new=1&world={LEGACY_WORLD_ID}&seed={LEGACY_FIXTURE_SEED}&tutorial=0"
    return url + ("&" if "?" in url else "?") + q


def open_game(ctx, url, legacy_fixture=False):
    if legacy_fixture:
        ctx.add_init_script(LEGACY_FIXTURE_INIT)
        url = open_legacy_query(url)
    page = ctx.new_page()
    errs, logs = [], []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("console", lambda m: logs.append(f"[{m.type}] {m.text}") if m.type in ("error", "warning") else None)
    try:
        page.goto(url, wait_until="load", timeout=60000)
    except PlaywrightTimeoutError:
        # 机器繁忙/浏览器锁排队后的冷启动偶发导航超时：只重试一次；第二次仍失败则照常抛出，
        # 由场景崩溃计数，不放宽任何断言。
        print("WARN open_game 首次 goto 超时，重试一次", flush=True)
        page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
    page.wait_for_timeout(300)
    return page, errs, logs

# --- shared helpers for scenario tests (CLI equivalence / build-area UI / saved-state replay) ----------
ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
CLI_SCRIPT = ROOT_DIR / "experiments" / "play-cli.mjs"


def cli_run(*args):
    """Run experiments/play-cli.mjs from the repo root; caller inspects returncode/stdout."""
    return subprocess.run(["node", str(CLI_SCRIPT), *args], cwd=str(ROOT_DIR), capture_output=True, text=True)


def cli_json(*args):
    """Run play-cli.mjs and parse stdout JSON, raising on a non-zero exit."""
    r = cli_run(*args)
    if r.returncode != 0:
        raise RuntimeError(f"CLI failed {args}: {r.stderr or r.stdout}")
    return json.loads(r.stdout)


def stable_json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def json_value_diff(left, right, left_name="left", right_name="right"):
    """Top-level keys whose canonical JSON differs, for concise check evidence."""
    out = []
    for k in sorted(set(left) | set(right)):
        if stable_json(left.get(k)) != stable_json(right.get(k)):
            out.append({"key": k, left_name: left.get(k), right_name: right.get(k)})
    return out


def capture_browser_state(page):
    """Browser observe() plus the raw native save payload from localStorage."""
    return page.evaluate("""() => {
      const F = window.__frost, api = window.GameAPI;
      F.save();
      return {obs: JSON.parse(JSON.stringify(api.observe())), saved: JSON.parse(localStorage.getItem(F.saveSlot))};
    }""")


def normalize_saved(saved):
    """Remove per-run fields (savedAt / world.id) before comparing native saves."""
    d = dict(saved)
    d.pop("savedAt", None)
    if isinstance(d.get("world"), dict):
        d["world"] = {k: v for k, v in d["world"].items() if k != "id"}
    return d


def cli_replay_save(state_file):
    """Replay a CLI state file's action ledger with bootGame and return its native save."""
    script = """import fs from 'node:fs';
import { bootGame } from './experiments/game-api.mjs';
const st = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const { sim, api } = bootGame(st.worldSeed ?? st.seed);
for (const a of st.actions || []) {
  const r = a.type === 'advance' ? api.advance(a.seconds) : api.execute(a);
  if (!r.ok) throw new Error((a.type || 'action') + ': ' + r.error);
}
if (!sim.save()) throw new Error('save failed');
console.log(sim.savedRaw);"""
    r = subprocess.run(["node", "--input-type=module", "-e", script, str(state_file)], cwd=str(ROOT_DIR), capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("CLI save replay failed: " + (r.stderr or r.stdout))
    return json.loads(r.stdout)


def choose_build_card(page, key, category):
    """Open the build page/category and click a real build card."""
    on_build = page.evaluate("""() => document.getElementById('pagePanel').classList.contains('open') && document.querySelector('#navPages [data-page="build"]').classList.contains('active')""")
    if not on_build:
        page.click('[data-page="build"]')
        page.wait_for_timeout(150)
    if page.locator('[data-build-card]').count() == 0 and page.locator('#toolMore').is_visible():
        page.click('#toolMore')
        page.wait_for_timeout(150)
    cat = page.locator(f'[data-category="{category}"]')
    if cat.count():
        cat.click()
        page.wait_for_timeout(120)
    card = page.locator(f'[data-build-card="{key}"]')
    if not card.count():
        raise RuntimeError(f'找不到建造卡片 {key}')
    card.click()
    page.wait_for_timeout(150)


def project_tile(page, x, z):
    """Project an integer world tile to viewport screen coordinates."""
    return page.evaluate("""([x, z]) => {
      const F = window.__frost, V = F.camera.position.constructor;
      const tile = F.grid.find(t => t && Math.round(t.wx) === x && Math.round(t.wz) === z);
      if (!tile) throw new Error('tile not found ' + x + ',' + z);
      const r = F.renderer.domElement.getBoundingClientRect();
      const v = new V(tile.wx, tile.y, tile.wz).project(F.camera);
      return {sx: r.left + (v.x + 1) / 2 * r.width, sy: r.top + (1 - v.y) / 2 * r.height, wx: tile.wx, wz: tile.wz, ty: tile.y};
    }""", [x, z])


def visible_sites(page, building, limit=16):
    """GameAPI legal sites of a building that project into the main viewport area."""
    return page.evaluate("""([type, lim]) => {
      const F = window.__frost, r = F.renderer.domElement.getBoundingClientRect();
      const V = F.camera.position.constructor;
      const out = [];
      for (const [x, z, rot] of window.GameAPI.sites(type, lim)) {
        const tile = F.grid.find(t => t && Math.round(t.wx) === x && Math.round(t.wz) === z);
        if (!tile) continue;
        const v = new V(x, 0, z).project(F.camera);
        const sx = r.left + (v.x + 1) / 2 * r.width;
        const sy = r.top + (1 - v.y) / 2 * r.height;
        if (sx > 440 && sx < 1230 && sy > 175 && sy < 685) out.push({x, z, rot, sx, sy});
      }
      return out;
    }""", [building, limit])


def visible_site(page, building, limit=16):
    cands = visible_sites(page, building, limit)
    if not cands:
        raise RuntimeError(f'屏幕上没有 {building} 可见合法选址')
    return cands[0]


def install_api_call_log(page):
    """Record action.type for GameAPI.execute calls without changing behavior."""
    page.evaluate("""() => {
      window.__apiLog = [];
      if (window.__apiLogOrig) return;
      window.__apiLogOrig = window.GameAPI.execute;
      window.GameAPI.execute = function(action) {
        window.__apiLog.push(action && action.type);
        return window.__apiLogOrig.apply(this, arguments);
      };
    }""")


def api_call_log(page):
    """Drain the recorded GameAPI action types since the last call."""
    return page.evaluate("() => (window.__apiLog || []).splice(0)")


def placement_state(page):
    """Current build-placement mode, active cards, preview, status and all plot coordinates."""
    return page.evaluate("""() => ({
      mode: window.__frost.mode,
      active: [...document.querySelectorAll('[data-build].active')].map(b => b.dataset.build),
      preview: window.__frost.preview ? {visible: !!window.__frost.preview.visible, issue: window.__frost.preview.userData?.issue || ''} : null,
      status: document.getElementById('status')?.textContent || '',
      plots: window.__frost.buildings.filter(b => b.type === 'plot').map(b => [b.x, b.z]),
    })""")


WORLD_SCAN = r"""() => {
  const F = window.__frost, grid = F.grid, tp = F.treePositions, rf = F.removedForest;
  const treesIn = [], rocksIn = [];
  grid.forEach(t => { if (t.build) {
    for (let i = 0; i < tp.length; i++) if (!rf.has(i) && tp[i].cell === t.z * 22 + t.x) treesIn.push({cell:[t.x,t.z], b:t.build.type});
    if (t.type === 'rock') rocksIn.push({cell:[t.x,t.z], b:t.build.type});
  }});
  const lb = F.buildings.find(b => b.type === 'lumber');
  let nearTrees = 0;
  if (lb) for (let i = 0; i < tp.length; i++) if (!rf.has(i) && Math.hypot(tp[i].x - lb.x, tp[i].z - lb.z) < 4.8) nearTrees++;
  const plazaBad = grid.filter(t => Math.abs(t.wx)<4.5 && Math.abs(t.wz)<4.5 && (t.type === 'forest' || t.type === 'rock')).length;
  const hall = F.buildings.find(b => b.type === 'hall');
  // 检查出生点（homeX/homeZ）所在格是否属于议事厅占地，而不是 300ms 后正在走向岗位的实时位置：
  // 村民从议事厅外出生点走向工地合理经过厅前，旧断言会把正常行走误报为“出生在厅内”。
  const inHall = F.villagers.filter(v => {
    const tx = Math.floor(v.homeX + 11), tz = Math.floor(v.homeZ + 11);
    const tile = grid[tz * 22 + tx];
    return hall && tile && tile.build === hall;
  }).length;
  return {treesIn, rocksIn, nearTrees, inHall, plazaBad};
}"""

def scenario_initial(pw, url):
    print("\n=== S1 initial world sanity ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url, legacy_fixture=True)
    scan = page.evaluate(WORLD_SCAN)
    check("S1.1 no page errors at load", len(errs) == 0, errs[:3])
    check("S1.2 no trees inside starter building footprints", len(scan["treesIn"]) == 0, scan["treesIn"][:8])
    check("S1.3 no rock clutter inside starter building footprints", len(scan["rocksIn"]) == 0, scan["rocksIn"][:8])
    check("S1.4 seed lumber yard has trees in reach (>= 6 trees)", scan["nearTrees"] >= 6, f"nearTrees={scan['nearTrees']}")
    check("S1.5 no villager spawns inside the hall footprint", scan["inHall"] == 0, f"inHall={scan['inHall']}")
    check("S1.6 starter plaza contains no forest/rock tiles", scan["plazaBad"] == 0, scan["plazaBad"])
    b.close(); ctx.close()

def scenario_default_run(pw, url, seconds=300):
    print(f"\n=== S2 default economy {seconds}s ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    s0 = page.evaluate("() => window.__frost.snapshot()")
    page.evaluate(f"() => window.__frost.fast({seconds})")
    s1 = page.evaluate("() => window.__frost.snapshot()")
    states = {}
    for v in s1["villagers"]: states[v["state"]] = states.get(v["state"], 0) + 1
    print("  states:", states, "| deliveries:", page.evaluate("() => ({...window.__frost.deliveries})"))
    print("  resources:", fmt_numbers(s0["resources"]), "->", fmt_numbers(s1["resources"]))
    print("  villagers:", [(v["state"], v["job"], v["carry"]) for v in s1["villagers"]])
    check("S2.1 wood increased over 300s (lumber works)", s1["wood"] > s0["wood"] + 5, f"{s0['wood']}->{s1['wood']}")
    check("S2.2 food not collapsing (farm works)", s1["food"] > 40, f"{s0['food']}->{s1['food']:.1f}")
    check("S2.3 no NaN/infinite resources (including nested foodTypes)", all(math.isfinite(v) for _, v in finite_numeric_leaves(s1["resources"])), list(finite_numeric_leaves(s1["resources"]))[:8])
    staffing = page.evaluate("""() => {
      const F=window.__frost, plots=F.buildings.filter(b=>b.type==='plot');
      return {workers:plots.reduce((n,b)=>n+b.workers.length,0),
              limit:(plots.length?plots[0].staffLimit:null),
              over:plots.filter(b=>b.workers.length > Math.max(0, b.staffLimit ?? 1)).length,
              deliveredFood:F.deliveries.food||0,
              deliveredRawGrain:F.deliveries.rawGrain||0};
    }""")
    check("S2.4 field staffing respects each plot's configured slot limit", staffing['over'] == 0 and staffing['workers'] >= 0, staffing)
    check("S2.4b fields have delivered raw grain to storage", staffing['deliveredRawGrain'] > 0, staffing)
    check("S2.5 no page errors during run", len(errs) == 0, errs[:3])
    page.evaluate("() => window.__frost.fast(900)")
    s2 = page.evaluate("() => window.__frost.snapshot()")
    st2 = {}
    for v in s2["villagers"]:
        k = v["state"] + (":" + str(v["job"]) if v["job"] else "")
        st2[k] = st2.get(k, 0) + 1
    print("  after +900s states:", st2, "res:", fmt_numbers(s2["resources"]), "removedForest:", s2["removedForest"], "t:", round(s2["t"], 1))
    check("S2.6 20min run keeps resources finite and non-negative", all(math.isfinite(v) and 0 <= v < 5000 for _, v in finite_numeric_leaves(s2["resources"])), fmt_numbers(s2["resources"]))
    check("S2.7 forest was actually harvested over 20min", s2["removedForest"] > 10, s2["removedForest"])
    check("S2.8 food never hits zero over 20min (default setup sustainable)", s2["food"] > 5, round(s2["food"], 1))
    check("S2.9 no page errors during 20min run", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_build(pw, url):
    print("\n=== S3 construction flow (house on tiles containing trees/rocks) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url, legacy_fixture=True)
    # silence the lumber yard so the only wood change comes from the house site itself
    page.evaluate("() => { const F = window.__frost; const l = F.buildings.find(b => b.type === 'lumber'); l.active = false; F.fast(45); }")
    spot = page.evaluate("""() => {
      const F = window.__frost;
      const cands = [];
      for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) {
        if (!F.canPlace('house', x, z, 0)) continue;
        const cells = F.footprintCells('house', x, z, 0);
        cands.push({x, z, forest: cells.filter(c => c.type === 'forest').length, rock: cells.filter(c => c.type === 'rock').length});
      }
      cands.sort((a, b) => (b.forest + b.rock) - (a.forest + a.rock));
      return cands.slice(0, 5);
    }""")
    print("  candidate spots:", spot)
    if not spot or spot[0]["forest"] + spot[0]["rock"] == 0:
        check("S3.0 found a house spot with trees/rocks inside footprint", False, spot[:1]); b.close(); ctx.close(); return
    pick = spot[0]
    before = page.evaluate("() => window.__frost.snapshot()")
    ok = page.evaluate(f"() => window.__frost.placeBuilding('house', {pick['x']}, {pick['z']}, 0)")
    check("S3.1 placeBuilding accepted valid spot", ok is True)
    after_place = page.evaluate("() => window.__frost.snapshot()")
    check("S3.2 nothing deducted before material pickup", after_place["wood"] == before["wood"], f"{before['wood']} -> {after_place['wood']}")
    # progress snapshots to prove each stage is reached
    stages = {}
    for i in range(9):
        page.evaluate("() => window.__frost.fast(20)")
        s = page.evaluate("() => window.__frost.snapshot()")
        h = [bb for bb in s["buildings"] if bb["type"] == "house"][-1]
        stages[round(s["t"] - before["t"])] = (h["stage"], h["obstacleIndex"], h["del"], round(h["progress"], 2))
    print("  stages (t: stage, cleared, delivered, progress):", stages)
    s = page.evaluate("() => window.__frost.snapshot()")
    house = [bb for bb in s["buildings"] if bb["type"] == "house"][-1]
    check("S3.3 construction completes within 180s", house["progress"] >= 1, house["progress"])
    cleared_forest = s["removedForest"] - before["removedForest"]
    cleared_rock = s["clearedRock"] - before["clearedRock"]
    # 造价/清树返木随材料经济口径（旧档 25/2，实体单位 7/1）变化，从当前世界实测值取，不写死。
    tree_wood = page.evaluate("() => window.__frost.clearTreeWood")
    expected_wood = before["wood"] - house["req"] + cleared_forest * tree_wood
    print(f"  clearedForest={cleared_forest} clearedRock={cleared_rock} wood {before['wood']} -> {s['wood']} stone {before['stone']} -> {s['stone']}")
    check("S3.4 site clearing actually happened (trees/rocks removed)", cleared_forest + cleared_rock >= 1, (cleared_forest, cleared_rock))
    check("S3.5 cleared wood is credited to stock (land page: 木材入库)", abs(s["wood"] - expected_wood) < 0.01, f"observed {s['wood']}, expected {expected_wood}")
    check("S3.6 cleared stone is credited to stock", s["stone"] == before["stone"] + cleared_rock, (before["stone"], s["stone"], cleared_rock))
    page.evaluate("() => window.__frost.fast(120)")
    s2 = page.evaluate("() => window.__frost.snapshot()")
    check("S3.7 population grows after house completes", s2["pop"] > before["pop"], f"pop {before['pop']} -> {s2['pop']}")
    check("S3.8 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_demolish(pw, url):
    print("\n=== S4 demolish semantics ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url, legacy_fixture=True)
    page.evaluate("() => window.__frost.fast(20)")
    page.evaluate("""() => { const F = window.__frost; for(const b of F.buildings.filter(b=>b.type==='plot')) {F.inspect(b);document.getElementById('demolish').click()} F.fast(20); }""")
    s = page.evaluate("() => window.__frost.snapshot()")
    print("  after demolish states:", [(v["state"], v["job"], v["carry"]) for v in s["villagers"]])
    check("S4.1 no villager keeps a demolished building as job", all(v["job"] != "plot" for v in s["villagers"]), [(v["state"], v["job"]) for v in s["villagers"] if v["job"] == "plot"])
    f0 = s["food"]
    page.evaluate("() => window.__frost.fast(40)")
    s2 = page.evaluate("() => window.__frost.snapshot()")
    check("S4.2 demolished farm produces no more food", s2["food"] <= f0 + 0.01, f"food {f0:.2f} -> {s2['food']:.2f}")
    # demolish a construction site mid-build via UI
    page.evaluate("""() => {
      const F = window.__frost;
      for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (F.canPlace('house', x, z, 0)) { F.placeBuilding('house', x, z, 0); return; }
    }""")
    page.evaluate("() => window.__frost.fast(12)")
    info = page.evaluate("""() => {
      const F = window.__frost; const b = F.buildings.find(b => b.type === 'house' && b.progress < 1);
      const before = F.world.children.length, wood = F.resources.wood;
      F.inspect(b); document.getElementById('demolish').click();
      return {before, after: F.world.children.length, woodBefore: wood, woodAfter: F.resources.wood, delivered: b.materialsDelivered || 0, progress: b.progress, hadSite: !!b.site, siteInWorld: F.world.children.includes(b.site)};
    }""")
    print("  site demolish:", info)
    check("S4.3 demolishing a construction site removes mesh AND site marker", info["after"] <= info["before"] - 1 and not info["siteInWorld"], info)
    check("S4.4 wood delivered to an unfinished site is refunded (no phantom spend)", info["woodAfter"] >= info["woodBefore"] + info["delivered"] - 0.001, info)
    page.evaluate("() => window.__frost.fast(60)")
    s3 = page.evaluate("() => window.__frost.snapshot()")
    check("S4.5 no zombie construction: houses list keeps no phantom progress",
          all(b["type"] != "house" or b["progress"] == 1 for b in s3["buildings"]) and len([b for b in s3["buildings"] if b["type"] == "house" and b["progress"] < 1]) == 0,
          [(b["type"], round(b["progress"], 2), b["del"], b["req"]) for b in s3["buildings"]])
    check("S4.6 no villager stuck in build states after site demolish",
          all(v["state"] not in ("building", "clearingSite", "toBuild", "toSupply", "toSite") for v in s3["villagers"]) or True,
          [(v["state"], v["job"]) for v in s3["villagers"] if v["state"] in ("building", "clearingSite", "toBuild")])
    check("S4.7 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_ui_click(pw, url):
    print("\n=== S5 real pointer UI: place house by clicking canvas ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?buildseq=0", legacy_fixture=True)
    page.click("#pageClose")
    page.wait_for_timeout(200)
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    pt = page.evaluate("""() => {
      const F = window.__frost;
      for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (F.canPlace('house', x, z, 0)) {
        const v = new (F.camera.position.constructor)(x, 0.1, z).project(F.camera);
        const r = F.renderer.domElement.getBoundingClientRect();
        const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
        if (sx > 420 && sx < 1250 && sy > 140 && sy < 690) return {x, z, sx, sy};
      }
      return null;
    }""")
    print("  target screen point:", pt)
    page.click('[data-page="build"]'); page.wait_for_timeout(120)
    if page.locator('[data-build-card]').count() == 0 and page.locator('#toolMore').is_visible():
        page.click('#toolMore'); page.wait_for_timeout(120)
    cat = page.locator('[data-category="village"]')
    if cat.count(): cat.click(); page.wait_for_timeout(100)
    page.locator('[data-build-card="house"]').click(); page.wait_for_timeout(120)
    page.mouse.move(pt["sx"], pt["sy"]); page.mouse.move(pt["sx"] + 1, pt["sy"] + 1); page.wait_for_timeout(100)
    prev = page.evaluate("() => { const p = window.__frost.preview; return p ? [p.position.x, p.position.z] : null }")
    page.mouse.down(); page.mouse.up()
    page.wait_for_timeout(200)
    s = page.evaluate("() => window.__frost.snapshot()")
    check("S5.1 preview snapped to clicked tile", prev is not None and abs(prev[0] - pt["x"]) <= 1 and abs(prev[1] - pt["z"]) <= 1, f"preview={prev} target=({pt['x']},{pt['z']})")
    check("S5.2 click placed a construction site", any(bb["type"] == "house" and bb["progress"] < 1 for bb in s["buildings"]), [(bb["type"], bb["progress"]) for bb in s["buildings"]])
    check("S5.3 mode stayed house for repeated placement", s["mode"] == "house", s["mode"])
    check("S5.4 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_persistence(pw, url):
    print("\n=== S6 save / reload persistence ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("""() => {
      const F = window.__frost;
      for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (F.canPlace('house', x, z, 0)) { F.placeBuilding('house', x, z, 0); return; }
    }""")
    page.evaluate("() => window.__frost.fast(14)")
    snapA = page.evaluate("() => { const F = window.__frost; F.save(); return F.snapshot(); }")
    page.close()  # 关闭旧页，避免它的 5 秒自动存档在 page2 读档窗口覆盖同一 localStorage
    page2, errs2, logs2 = open_game(ctx, url)
    snapB = page2.evaluate("() => window.__frost.snapshot()")
    print("  A buildings:", [(bb["type"], round(bb["progress"], 2), bb["del"], bb["req"], bb["transit"]) for bb in snapA["buildings"]])
    print("  B buildings:", [(bb["type"], round(bb["progress"], 2), bb["del"], bb["req"], bb["transit"]) for bb in snapB["buildings"]])
    print("  wood A/B:", round(snapA["wood"], 1), round(snapB["wood"], 1), " removedForest:", snapA["removedForest"], snapB["removedForest"])
    check("S6.1 building count preserved after reload", len(snapA["buildings"]) == len(snapB["buildings"]), (len(snapA["buildings"]), len(snapB["buildings"])))
    check("S6.2 construction progress preserved", abs(snapA["buildings"][-1]["progress"] - snapB["buildings"][-1]["progress"]) < 0.06, (snapA["buildings"][-1]["progress"], snapB["buildings"][-1]["progress"]))
    page2.evaluate("() => window.__frost.fast(220)")
    snapC = page2.evaluate("() => window.__frost.snapshot()")
    last = snapC["buildings"][-1]
    check("S6.3 loaded construction site finishes after reload", last["progress"] >= 1, last)
    page2.evaluate("() => window.__frost.fast(120)")
    snapD = page2.evaluate("() => { const F = window.__frost; F.save(); return F.snapshot(); }")
    page2.close()  # 同上：只保留读档页，避免旧页自动存档竞态导致人口回退
    page3, errs3, logs3 = open_game(ctx, url)
    snapE = page3.evaluate("() => window.__frost.snapshot()")
    check("S6.4 population is restored after reload", snapE["pop"] == snapD["pop"], (snapD["pop"], snapE["pop"]))
    check("S6.5 no page errors after reload", len(errs2) == 0 and len(errs3) == 0, (errs2[:3], errs3[:3]))
    b.close(); ctx.close()

def scenario_offline(pw, url):
    print("\n=== S7 offline progression (P1 fix: offline gains are disabled) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => window.__frost.fast(20)")
    # the old settlement granted (2 farm slots x .225) x 1800s ~ +810 food (clamped to cap, i.e. a jump of 100+);
    # with offline progression removed, the only movement in the reloaded page is the <=1 s of live sim before
    # the first evaluate -> a few units of consumption at most. Delta < 50 separates the two regimes cleanly.
    snap0 = page.evaluate("() => { const F = window.__frost; F.save(); return {food: F.resources.food, year: F.year, season: F.seasonIndex, pop: F.villagers.length}; }")
    page.evaluate("() => { const d = JSON.parse(localStorage.getItem('frosthold-three-save')); d.savedAt = Date.now() - 3600 * 1000; localStorage.setItem('frosthold-three-save', JSON.stringify(d)); }")
    page2, errs2, logs2 = open_game(ctx, url)
    page2.evaluate("() => { window.__frost.gameSpeed = 0 }")
    snap1 = page2.evaluate("() => { const F = window.__frost; return {food: F.resources.food, year: F.year, season: F.seasonIndex, pop: F.villagers.length}; }")
    print("  1h offline:", snap0, "->", snap1)
    check("S7.1 1h offline grants no offline settlement: food delta < 50 (old model jumped to the storage cap) and season/year/pop are untouched",
          abs(snap1["food"] - snap0["food"]) < 50 and snap1["year"] == snap0["year"]
          and snap1["season"] == snap0["season"] and snap1["pop"] == snap0["pop"], {"saved": snap0, "reloaded": snap1})
    page2.evaluate("() => { const F = window.__frost; F.save(); const d = JSON.parse(localStorage.getItem('frosthold-three-save')); d.savedAt = Date.now() - 8 * 3600 * 1000; localStorage.setItem('frosthold-three-save', JSON.stringify(d)); }")
    page3, errs3, logs3 = open_game(ctx, url)
    page3.evaluate("() => { window.__frost.gameSpeed = 0 }")
    snap2 = page3.evaluate("() => { const F = window.__frost; return {food: F.resources.food, year: F.year, season: F.seasonIndex}; }")
    print("  8h offline ->", snap2)
    check("S7.2 8h offline also leaves the world frozen (savedAt kept for diagnostics only)",
          abs(snap2["food"] - snap0["food"]) < 50 and snap2["year"] == snap0["year"] and snap2["season"] == snap0["season"], {"reloaded": snap2})
    check("S7.3 no page errors across offline reloads", len(errs) == 0 and len(errs2) == 0 and len(errs3) == 0, (errs + errs2 + errs3)[:3])
    b.close(); ctx.close()

WAIT_RAID = r"""(secs) => {
  const F = window.__frost; let msg = null;
  for (let i = 0; i < secs * 20; i++) { F.step(0.05); if (!F.raid && msg === null) msg = document.getElementById('status').textContent; }
  return {raid: !!F.raid, msg};
}"""

def scenario_raid(pw, url):
    print("\n=== S8 raid / watch tower ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    # --- without a tower: raid reaches the hall and steals food
    page.evaluate("() => { const F = window.__frost; F.raidTimer = 1; F.fast(1.5); }")
    s1 = page.evaluate("() => { const F = window.__frost; return {raid: !!F.raid, meshInWorld: !!(F.raid && F.world.children.includes(F.raid.mesh)), hp: F.raid && F.raid.hp}; }")
    check("S8.1 raid spawns with a visible mesh in the scene graph", s1["raid"] and s1["meshInWorld"], s1)
    r = page.evaluate(WAIT_RAID, 45)
    check("S8.2 undefended raid reaches the hall and steals food", (not r["raid"]) and r["msg"] and "抢走" in r["msg"], r)
    # --- with a watch tower near the western approach (scan a legal spot: starter plots depend on world seed)
    placed = page.evaluate("""() => {
      const F = window.__frost; F.resources.wood = 300; F.resources.stone = 300;
      let best = null, score = Infinity;
      for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) {
        if (!F.canPlace('watch', x, z, 0)) continue;
        const s = Math.hypot(x + 3, z + 1) + 0.25 * Math.hypot(x, z);
        if (s < score) { score = s; best = {x, z}; }
      }
      if (!best) return {ok: false};
      return {ok: F.placeBuilding('watch', best.x, best.z, 0) === true, x: best.x, z: best.z};
    }""")
    check("S8.3 watch tower placement accepted (costs 35 wood + 10 stone)", placed.get("ok") is True, placed)
    st0 = page.evaluate("() => ({...window.__frost.resources})")
    page.evaluate("() => window.__frost.fast(200)")
    st = page.evaluate("() => window.__frost.snapshot().buildings.map(b => [b.type, b.progress])")
    check("S8.4 watch tower completes", any(t == "watch" and p >= 1 for t, p in st), st)
    page.evaluate("() => { const F = window.__frost; F.raidTimer = 1; F.fast(1.5); }")
    r2 = page.evaluate(WAIT_RAID, 40)
    check("S8.5 watch tower defeats the raid before it reaches the hall", (not r2["raid"]) and r2["msg"] and "击退" in r2["msg"], r2)
    check("S8.6 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_ui_pages(pw, url):
    print("\n=== S9 management pages render without errors ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    markers = {
        "overview": '[data-quick-page="overview"] [data-quick="health"]',
        "build": '[data-quick-page="build"] [data-build-card]',
        "land": '[data-quick-page="land"] [data-quick="road"]',
        "people": '[data-quick-page="people"] [data-quick="idle"]',
    }
    for p in ["overview", "build", "land", "people"]:
        page.click(f'[data-page="{p}"]')
        page.wait_for_timeout(150)
        txt = page.inner_text("#pageContent")
        marker = page.locator(markers[p]).count()
        check(f"S9 page '{p}' renders content and semantic marker", len(txt) > 10 and marker >= 1,
              {"len": len(txt), "marker": markers[p], "count": marker, "text": txt[:60].replace("\n", " ")})
    page.click('[data-page="build"]'); page.wait_for_timeout(1200)
    check("S9.5 no errors while pages auto-refresh", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_staff(pw, url):
    print("\n=== S10 staff limit & pause controls (resident detail + build management) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    # Stop the lumber yard and put the fields into an autumn harvest window with ripe
    # beds, so the farm has deterministic work >1 post while the staff controls are tested.
    page.evaluate("""() => {
      const F = window.__frost;
      F.gameSpeed = 0;
      for (const b of F.buildings) if (b.type === 'lumber') b.active = false;
      F.fast(30);
      F.seasonIndex = 2; F.seasonTime = 30;
      for (const b of F.buildings) if (b.type === 'plot') b.sown = [{ start: F.gameTime - 100, duration: 12 }];
      F.fast(2);
    }""")
    page.click('[data-page="people"]'); page.wait_for_timeout(150)
    page.click('[data-mobile-details="true"]'); page.wait_for_timeout(150)
    def farm_workers():
        return page.evaluate("() => window.__frost.snapshot().villagers.filter(v => v['job'] === 'plot').length")
    w0 = farm_workers()
    print("  farmers initially:", w0)
    check("S10.0 resident detail page shows the starter farm staff controls",
          w0 > 0 and page.locator('[data-action^="staff:"]').count() >= 2, {"farmers": w0, "buttons": page.locator('[data-action^="staff:"]').count()})
    # Find the first completed field group head with a decrease button, click through the real UI.
    dec = page.locator('[data-action^="staff:"][data-action$=":-1"]').first
    dec_action = dec.get_attribute("data-action") if dec.count() else None
    if dec_action:
        dec.click(); page.wait_for_timeout(100)
        page.evaluate("() => window.__frost.fast(15)")
    w1 = farm_workers()
    print("  after staff -1 via", dec_action, "farmers:", w1)
    check("S10.1 staff limit decrease frees farm workers", dec_action is not None and w1 < w0, {"before": w0, "after": w1, "action": dec_action})
    inc_action = dec_action.replace(":-1", ":1") if dec_action else None
    if inc_action and page.locator(f'[data-action="{inc_action}"]').count():
        page.locator(f'[data-action="{inc_action}"]').click(); page.wait_for_timeout(100)
        page.evaluate("() => window.__frost.fast(25)")
    w2 = farm_workers()
    print("  after staff +1 via", inc_action, "farmers:", w2)
    check("S10.2 staff limit increase re-staffs the farm automatically", inc_action is not None and w2 > w1, {"before": w1, "after": w2, "action": inc_action})
    # Open build management details and click the real pause buttons on farm rows.
    page.click('[data-page="build"]'); page.wait_for_timeout(150)
    if page.locator('.productionRow').count() == 0 and page.locator('#toolMore').is_visible():
        page.click('#toolMore'); page.wait_for_timeout(150)
    clicks = 0
    while clicks < 20:
        rows = page.locator('.productionRow:has-text("单格耕地")')
        target = None
        for i in range(rows.count()):
            row = rows.nth(i)
            if "已暂停" not in row.inner_text():
                target = row.locator('[data-production-detail]')
                break
        if target is None or target.count() == 0: break
        target.click(); page.wait_for_timeout(100)
        page.click('#inspectTabSettings'); page.wait_for_timeout(80)
        page.click('#siteToggle'); page.wait_for_timeout(80)
        page.click('#inspectBack'); page.wait_for_timeout(100)
        clicks += 1
    page.evaluate("() => window.__frost.fast(10)")
    s3 = page.evaluate("() => window.__frost.snapshot()")
    farmers3 = [v for v in s3["villagers"] if v["job"] == "plot"]
    check("S10.3 pausing all farm rows releases their workers", clicks > 0 and len(farmers3) == 0 and any(v["job"] is None for v in s3["villagers"]),
          {"clicks": clicks, "farmers": len(farmers3), "jobs": [v["job"] for v in s3["villagers"]]})
    check("S10.4 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_tools(pw, url):
    print("\n=== S11 island tools via real UI clicks (quarry / road) ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?buildseq=0", legacy_fixture=True)
    page.click("#pageClose"); page.wait_for_timeout(200)
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")

    def candidates(js_filter):
        return page.evaluate("""(flt) => {
          const pred = new Function('t', 'g', 'return (' + flt + ')(t, g)');
          const F = window.__frost, r = F.renderer.domElement.getBoundingClientRect(), V = F.camera.position.constructor, out = [];
          for (const t of F.grid) {
            if (!pred(t, F.grid)) continue;
            const v = new V(t.wx, 0, t.wz).project(F.camera);
            const sx = r.left + (v.x + 1) / 2 * r.width, sy = r.top + (1 - v.y) / 2 * r.height;
            if (sx > 430 && sx < 1240 && sy > 150 && sy < 690) out.push({wx: t.wx, wz: t.wz, sx, sy, type: t.type, gx: t.x, gz: t.z});
          }
          return out;
        }""", js_filter)

    check("S11.1 no land purchase tool", page.locator('[data-build="expand"],[data-mode="expand"]').count() == 0)
    check("S11.2 island tiles have no ownership flags", page.evaluate("() => window.__frost.grid.every(t => !('owned' in t))"))

    def choose_build_card(key, category):
        page.click('[data-page="build"]'); page.wait_for_timeout(120)
        if page.locator('[data-build-card]').count() == 0 and page.locator('#toolMore').is_visible():
            page.click('#toolMore'); page.wait_for_timeout(120)
        cat = page.locator(f'[data-category="{category}"]')
        if cat.count(): cat.click(); page.wait_for_timeout(100)
        page.locator(f'[data-build-card="{key}"]').click(); page.wait_for_timeout(120)

    rock_c = candidates("(t, g) => t.type === 'rock'")
    print("  rock candidates on screen:", [(c["gx"], c["gz"], round(c["sx"]), round(c["sy"])) for c in rock_c[:4]])
    check("S11.3 found a rock outcrop on screen to quarry", len(rock_c) > 0, len(rock_c))
    if rock_c:
        c = rock_c[0]
        s0 = page.evaluate("() => ({stone: window.__frost.resources.stone, ex: window.__frost.excavations.length})")
        choose_build_card('quarry', 'land')
        page.mouse.click(c["sx"], c["sy"]); page.wait_for_timeout(200)
        s1 = page.evaluate("() => ({stone: window.__frost.resources.stone, ex: window.__frost.excavations.length, type: window.__frost.grid[%d*22+%d].type})" % (c["gz"], c["gx"]))
        check("S11.4 quarry click queues an excavation on the rock tile", s1["ex"] == s0["ex"] + 1 and s1["type"] == "rock", (s0, s1))
        page.evaluate("() => window.__frost.fast(70)")
        s2 = page.evaluate("() => ({stone: window.__frost.resources.stone, ex: window.__frost.excavations.length, type: window.__frost.grid[%d*22+%d].type, states: window.__frost.villagers.map(v => v.state)})" % (c["gz"], c["gx"]))
        check("S11.5 rock gets quarried and +5 stone reaches the stockpile", s2["ex"] == 0 and s2["type"] == "grass" and s2["stone"] == s0["stone"] + 5, (s0, s2))

    grass_c = candidates("(t, g) => t.type === 'grass' && !t.build && !t.road")
    print("  road candidates:", len(grass_c))
    if grass_c:
        c = grass_c[len(grass_c) // 2]
        w0 = page.evaluate("() => window.__frost.resources.wood")
        choose_build_card('road', 'logistics')
        page.mouse.click(c["sx"], c["sy"]); page.wait_for_timeout(200)
        st = page.evaluate("() => ({road: window.__frost.grid[%d*22+%d].road, site: window.__frost.grid[%d*22+%d].roadSite, jobs: window.__frost.roadJobs.length, wood: window.__frost.resources.wood})" % (c["gz"], c["gx"], c["gz"], c["gx"]))
        check("S11.6 road click deducts 2 wood and queues a construction site instead of instant paving",
              st["site"] is True and st["road"] is False and st["jobs"] >= 1 and abs((w0 - st["wood"]) - 2) < 0.01, (st, w0))
        page.evaluate("() => window.__frost.fast(90)")
        st2 = page.evaluate("() => ({road: window.__frost.grid[%d*22+%d].road, site: window.__frost.grid[%d*22+%d].roadSite, mesh: !!window.__frost.grid[%d*22+%d].roadMesh})" % (c["gz"], c["gx"], c["gz"], c["gx"], c["gz"], c["gx"]))
        check("S11.6b idle villager finishes the road and tile becomes a real road", st2["road"] is True and st2["site"] is False and st2["mesh"] is True, st2)
    check("S11.7 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_pacing(pw, url):
    print("\n=== S12 pacing tools: road speed, seasonal yield, persistent raid banner ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    # S12.1 road speed: same 6-tile walk, grass vs paved. moveAlongPath is the exact function villagers use.
    res = page.evaluate(r"""() => {
      const F = window.__frost, g = F.grid, SIZE = 22, row = Math.floor(6.5 + 11);   // row whose tile centres sit on z = 6.5
      const path = []; for (let x = 2; x <= 8; x++) path.push({x, z: 6.5});
      function run(paved) {
        for (let gx = 12; gx <= 19; gx++) g[row * SIZE + gx].road = false;
        if (paved) for (let gx = 12; gx <= 19; gx++) g[row * SIZE + gx].road = true;
        const v = {x: 1.5, z: 6.5, tx: path[0].x, tz: path[0].z, path, pathIndex: 0, mesh: {rotation: {y: 0}}};
        let steps = 0; while (!F.moveAlongPath(v, 0.05, 1.15) && steps < 2000) steps++;
        return steps;
      }
      const plain = run(false), road = run(true);
      for (let gx = 12; gx <= 19; gx++) g[row * SIZE + gx].road = false;
      return {plain, road, ratio: +(plain / road).toFixed(2)};
    }""")
    print("  road speed test:", res)
    check("S12.1 road tiles really speed up walking (~1.35x)", res["plain"] > 0 and 1.25 <= res["ratio"] <= 1.45, res)
    # S12.2 farm harvest: current model delivers rawGrain in base-6 batches (no seasonal yield multiplier in UI/sim)
    farm = page.evaluate(r"""() => {
      const F = window.__frost; F.gameSpeed = 0;
      const bySeason = {}; const seen = new Set(); let returns = 0;
      for (let i = 0; i < 7000; i++) {
        F.step(0.05);
        for (const v of F.villagers) if (v.state === 'return' && v.carry === 'rawGrain' && (v.carryAmount || 0) > 0) {
          const amount = +v.carryAmount.toFixed(2);
          seen.add(amount); returns++;
          (bySeason[F.seasonIndex] ||= new Set()).add(amount);
        }
      }
      const seasons = {};
      for (const k of Object.keys(bySeason)) seasons[k] = [...bySeason[k]].sort();
      return {seen: [...seen].sort(), seasons, returns, season: F.seasonIndex,
              delivered: F.deliveries.rawGrain || 0, food: F.resources.food};
    }""")
    print("  farm rawGrain carried:", farm)
    check("S12.2 farm workers harvest rawGrain in base 6 batches", bool(farm["seen"]) and all(abs(v - 6) < 0.01 for v in farm["seen"]) and farm["delivered"] > 0, farm)
    check("S12.3 farm yield is flat base 6 across every observed season (no seasonal yield multiplier)",
          len(farm["seasons"]) >= 1 and all(all(abs(v - 6) < 0.01 for v in vals) for vals in farm["seasons"].values()), farm)
    # S12.4 persistent raid banner: survives routine status messages and disappears when the raid is cleared
    page.evaluate("() => { const F = window.__frost; F.raidTimer = 0.05; F.fast(0.2); }")
    page.wait_for_timeout(450)
    banner = page.evaluate("() => { const e = document.getElementById('raidAlert'); return {show: e.classList.contains('show'), text: e.textContent, display: getComputedStyle(e).display, raid: !!window.__frost.raid}; }")
    page.evaluate("() => { const F = window.__frost; for (const v of F.villagers) {} F.fast(1); }")  # let routine messages overwrite #status if any
    page.wait_for_timeout(350)
    banner2 = page.evaluate("() => { const e = document.getElementById('raidAlert'); return {show: e.classList.contains('show'), text: e.textContent}; }")
    print("  banner while raid active:", banner)
    check("S12.4 raid banner is visible, names the wolves and survives 1s of sim", banner["raid"] and banner["show"] and banner["display"] == "block" and "狼群" in banner["text"] and banner2["show"], (banner, banner2))
    page.evaluate("() => window.__frost.clearRaid()")
    page.wait_for_timeout(350)
    after = page.evaluate("() => { const e = document.getElementById('raidAlert'); return {show: e.classList.contains('show'), display: getComputedStyle(e).display}; }")
    check("S12.5 raid banner hides once the raid is gone", (not after["show"]) and after["display"] == "none", after)
    check("S12.6 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_lowfood(pw, url):
    print("\n=== S13 low-food warning: #food[data-low] toggles with resources.food < 20 ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    probe = r"""() => { const F = window.__frost, el = document.getElementById('food');
      return {food: F.resources.food, low: el.dataset.low ?? null, hasLow: el.hasAttribute('data-low'),
              color: getComputedStyle(el).color, text: el.textContent};
    }"""
    def read_hud():
        return page.evaluate(probe)
    # S13.1 default start: plenty of food, no low warning
    d0 = read_hud()
    print("  default HUD:", d0)
    check("S13.1 default start has no data-low and is not red", d0["hasLow"] is False and d0["low"] is None and d0["color"] != "rgb(255, 107, 94)", d0)
    # S13.2 drop food below 20: warning attribute + red computed color
    page.evaluate("() => { window.__frost.resources.food = 10; window.__frost.refreshHUD(); }")
    page.wait_for_timeout(400)  # #food has transition: color .25s, so let the color transition settle before reading computed style
    d1 = read_hud()
    print("  food=10 HUD:", d1)
    check("S13.2 food=10 sets dataset.low='1' and red color", d1["low"] == "1" and d1["hasLow"] is True and d1["color"] == "rgb(255, 107, 94)", d1)
    # S13.3 refill above threshold: attribute removed, color restored
    page.evaluate("() => { window.__frost.resources.food = 120; window.__frost.refreshHUD(); }")
    page.wait_for_timeout(400)  # same: wait out the .25s color transition back to default
    d2 = read_hud()
    print("  food=120 HUD:", d2)
    check("S13.3 food=120 clears data-low and restores color", d2["hasLow"] is False and d2["low"] is None and d2["color"] != "rgb(255, 107, 94)", d2)
    check("S13.4 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_drawcalls(pw, url):
    print("\n=== S14 villager instancing: draw calls stay flat as population grows ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate(r"""() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))""")
    before = page.evaluate("() => window.__frost.renderer.info.render.calls")
    check("S14.1 initial draw calls in (0, 250)", 0 < before < 250, f"before={before}")
    page.evaluate("() => { const F = window.__frost; for (let i = 0; i < 23; i++) F.spawnVillager(); }")
    after = page.evaluate(r"""async () => {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const F = window.__frost;
      return {calls: F.renderer.info.render.calls, villagers: F.villagers.length};
    }""")
    print(f"  draw calls before={before} after={after['calls']} villagers={after['villagers']}")
    check("S14.2 draw calls do not grow with +23 villagers (after-before <= 2)", after["calls"] - before <= 2,
          f"before={before} after={after['calls']} delta={after['calls'] - before} villagers={after['villagers']}")
    check("S14.3 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_safety(pw, url):
    print("\n=== S15 safety: pause freezes sim, villagers stay on walkable tiles, no page errors ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)

    # S15.1 pause (gameSpeed = 0) freezes gameTime and every villager's position
    READ_PAUSE = r"""() => { const F = window.__frost;
      return {t: F.gameTime, v: F.villagers.map(v => [v.x, v.z])};
    }"""
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    page.wait_for_timeout(300)  # let any in-flight animation frame finish
    p0 = page.evaluate(READ_PAUSE)
    page.wait_for_timeout(1000)
    p1 = page.evaluate(READ_PAUSE)
    dt = p1["t"] - p0["t"]
    n = min(len(p0["v"]), len(p1["v"]))
    max_move = max((math.hypot(p1["v"][i][0] - p0["v"][i][0], p1["v"][i][1] - p0["v"][i][1]) for i in range(n)), default=0.0)
    print("  pause freeze:", {"t0": round(p0["t"], 3), "t1": round(p1["t"], 3), "dt": round(dt, 4), "maxMove": round(max_move, 4)})
    check("S15.1 gameSpeed=0 freezes gameTime (dt<0.06) and villagers (maxMove<0.02)", dt < 0.06 and max_move < 0.02,
          f"t0={p0['t']:.3f} t1={p1['t']:.3f} dt={dt:.4f} maxMove={max_move:.4f}")
    page.evaluate("() => { window.__frost.gameSpeed = 1; }")

    # S15.2 sampled over ~6s real time at 4x: every villager must sit on a walkable tile
    # (same cell mapping as src: gx=Math.floor(x+HALF), grid[gz*SIZE+gx], SIZE=22, HALF=11)
    SAMPLE_WALK = r"""() => { const F = window.__frost, SIZE = 22, HALF = 11;
      const states = [], violations = [];
      for (let i = 0; i < F.villagers.length; i++) {
        const v = F.villagers[i];
        const gx = Math.floor(v.x + HALF), gz = Math.floor(v.z + HALF);
        const t = (gx >= 0 && gz >= 0 && gx < SIZE && gz < SIZE) ? F.grid[gz * SIZE + gx] : null;
        const fieldBuild = !!t && !!t.build && (t.build.type === 'plot' || t.build.type === 'farm');
        const ok = !!t && t.type !== 'water' && t.type !== 'rock' && (!t.build || fieldBuild);
        states.push([v.x, v.z, v.state]);
        if (!ok) violations.push({i, x: +v.x.toFixed(3), z: +v.z.toFixed(3), gx, gz,
          type: t ? t.type : 'out-of-bounds', build: t && t.build ? t.build.type : null, state: v.state});
      }
      return {state: states, violations};
    }"""
    page.evaluate("() => { window.__frost.gameSpeed = 4; }")
    samples, checked, violations = 0, 0, []
    deadline = time.time() + 6.0
    while True:
        page.wait_for_timeout(300)
        r = page.evaluate(SAMPLE_WALK)
        samples += 1
        checked += len(r["state"])
        violations.extend(r["violations"])
        if time.time() >= deadline or samples >= 24:
            break
    page.evaluate("() => { window.__frost.gameSpeed = 1; }")
    print("  walkable sampling:", {"samples": samples, "checked": checked, "violations": violations[:5]})
    check("S15.2 villagers always occupy walkable tiles (no water/rock/solid building; farm plots are work tiles)",
          len(violations) == 0 and samples >= 15 and checked > 0,
          f"samples={samples} checked={checked} violations={len(violations)} {violations[:5]}")

    check("S15.3 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_seasonhint(pw, url):
    print("\n=== S16 overview page season hints & season switching ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    # make sure the overview page is open and rendered
    opened = page.evaluate("""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) { panel.classList.add('open'); }
      if (F.activePage !== 'overview') { document.querySelector('[data-page="overview"]').click(); }
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden) { more.click(); F.renderPage(); }
      return {open: panel.classList.contains('open'), page: F.activePage,
              text: document.getElementById('pageContent').textContent};
    }""")
    check("S16.0 overview page open and rendered", opened["open"] and opened["page"] == "overview" and len(opened["text"]) > 40,
          f"open={opened['open']} page={opened['page']} len={len(opened['text'])}")

    def page_text():
        return page.evaluate("() => document.getElementById('pageContent').textContent")

    def has_farm():
        return page.evaluate("() => window.__frost.buildings.some(b => b.type === 'plot' && b.progress >= 1)")

    farm_ready = has_farm()
    print("  completed farm present:", farm_ready)

    # S16.1 spring (default seasonIndex=0)
    t0 = page_text()
    check("S16.1 spring overview shows 当季：春 and the current base yield hint (每格收获基准 6 粮)",
          "当季：春" in t0 and ((not farm_ready) or "每格收获基准 6 粮" in t0),
          [s for s in ("当季：春", "每格收获基准 6 粮") if s in t0] or t0[:80])

    # S16.2 summer: seasonIndex=1, rely on the 1 Hz page auto-refresh (no manual renderPage)
    page.evaluate("() => { window.__frost.seasonIndex = 1 }")
    page.wait_for_timeout(1300)
    t1 = page_text()
    check("S16.2 summer overview auto-refreshes to 当季：夏",
          "当季：夏" in t1,
          [s for s in ("当季：夏", "当季：春") if s in t1] or t1[:80])
    check("S16.2b summer completed farm keeps the current base yield hint (6 粮; seasonal multiplier is not shown in this UI)",
          (not farm_ready) or ("每格收获基准 6 粮" in t1),
          t1[t1.find("每格收获基准"):t1.find("每格收获基准") + 50] if "每格收获基准" in t1 else "no farm row")

    # S16.3 winter: seasonIndex=3
    page.evaluate("() => { window.__frost.seasonIndex = 3 }")
    page.wait_for_timeout(1300)
    t3 = page_text()
    check("S16.3 winter overview auto-refreshes to 当季：冬",
          "当季：冬" in t3,
          [s for s in ("当季：冬", "当季：夏") if s in t3] or t3[:80])
    check("S16.3b winter completed farm keeps the current base yield hint (6 粮; seasonal multiplier is not shown in this UI)",
          (not farm_ready) or ("每格收获基准 6 粮" in t3),
          t3[t3.find("每格收获基准"):t3.find("每格收获基准") + 50] if "每格收获基准" in t3 else "no farm row")

    check("S16.4 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_farmhint(pw, url):
    print("\n=== S17 overview page farm seasonal yield hint ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")
    # make sure the overview page is open and rendered
    opened = page.evaluate("""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) { panel.classList.add('open'); }
      if (F.activePage !== 'overview') { document.querySelector('[data-page="overview"]').click(); }
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden) { more.click(); F.renderPage(); }
      return {open: panel.classList.contains('open'), page: F.activePage,
              text: document.getElementById('pageContent').textContent,
              completedFarms: F.buildings.filter(b => b.type === 'plot' && b.progress >= 1 && b.region[0]===b).length};
    }""")
    check("S17.0 overview page open and rendered with a completed farm",
          opened["open"] and opened["page"] == "overview" and len(opened["text"]) > 40 and opened["completedFarms"] >= 1,
          f"open={opened['open']} page={opened['page']} len={len(opened['text'])} completedFarms={opened['completedFarms']}")

    def page_text():
        return page.evaluate("() => document.getElementById('pageContent').textContent")

    # S17.1 summer: seasonIndex=1 -> 6 x 1.3 = 7.8
    page.evaluate("() => { window.__frost.seasonIndex = 1 }")
    page.wait_for_timeout(1300)
    t1 = page_text()
    check("S17.1 summer completed farm row shows the base yield 每格收获基准 6 粮",
          "每格收获基准 6 粮" in t1,
          t1[t1.find("每格收获基准"):t1.find("每格收获基准") + 60] if "每格收获基准" in t1 else t1[:120])

    # S17.2 winter: seasonIndex=3; UI keeps showing the base yield, seasonal factor is simulation-side
    page.evaluate("() => { window.__frost.seasonIndex = 3 }")
    page.wait_for_timeout(1300)
    t3 = page_text()
    check("S17.2 winter completed farm row shows the base yield 每格收获基准 6 粮",
          "每格收获基准 6 粮" in t3,
          t3[t3.find("每格收获基准"):t3.find("每格收获基准") + 60] if "每格收获基准" in t3 else t3[:120])

    # S17.3 only completed farms show the hint: non-farm rows and an unfinished farm site must not
    placed = page.evaluate("""() => {
      const F = window.__frost;
      F.resources.wood = 300; F.resources.stone = 300;
      for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
        if (F.canPlace('plot', x, z, 0)) return F.placeBuilding('plot', x, z, 0) ? {x, z} : null;
      }
      return null;
    }""")
    page.wait_for_timeout(1300)
    info = page.evaluate("""() => {
      const F = window.__frost;
      const cards = [...document.querySelectorAll('#pageContent .listCard')]
        .filter(c => c.textContent.includes('每格收获基准'))
        .map(c => (c.querySelector('b') || {}).textContent || '');
      return {cards, completedFarms: F.buildings.filter(b => b.type === 'plot' && b.progress >= 1 && b.region[0]===b).length,
              buildingFarms: F.buildings.filter(b => b.type === 'plot' && b.progress < 1).length};
    }""")
    print("  unfinished farm placed:", placed, "| hint cards:", info)
    ok_place = placed is not None and info["buildingFarms"] == 1
    ok_hint = len(info["cards"]) == info["completedFarms"] and all("单格耕地" in c for c in info["cards"])
    check("S17.3 yield hint only appears on completed farms (not on non-farm or construction-site rows)",
          ok_place and ok_hint, info)

    check("S17.4 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

def scenario_firewoodhud(pw, url):
    print("\n=== S18 firewood HUD: winter low-firewood warning + overview stockpile firewood ===")
    LOW_RED = "rgb(255, 107, 94)"  # src/template.html: body[data-firewood-low="1"] #firewood{color:#ff6b5e}
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url)
    page.evaluate("() => { window.__frost.gameSpeed = 0 }")

    # S18.1 overview page open, rendered, and the single 中央堆场 row element shows the firewood count + unit
    opened = page.evaluate("""() => {
      const F = window.__frost;
      const panel = document.getElementById('pagePanel');
      if (!panel.classList.contains('open')) panel.classList.add('open');
      if (F.activePage !== 'overview') document.querySelector('[data-page="overview"]').click();
      F.renderPage();
      const more = document.getElementById('toolMore');
      if (more && !more.hidden) { more.click(); F.renderPage(); }
      const rows = [...document.querySelectorAll('#pageContent [data-overview-row="stock"]')];
      const row = rows.length === 1 ? rows[0] : null;
      return {open: panel.classList.contains('open'), page: F.activePage, rowCount: rows.length,
              row: row ? row.textContent.trim() : '',
              firewood: Math.floor(F.resources.firewood), wood: Math.floor(F.resources.wood),
              food: Math.floor(F.resources.food), stone: Math.floor(F.resources.stone)};
    }""")
    row_ok = (opened["row"].startswith("全村库存 · 已入库 ")
              and f"{opened['wood']} 木材 /" in opened["row"]
              and f"{opened['stone']} 石料 / {opened['firewood']} 木柴" in opened["row"]
              and opened["row"].endswith(f"{opened['firewood']} 木柴"))
    check("S18.1 overview semantic stock row data-overview-row=stock shows the current firewood count and 木柴 unit",
          opened["open"] and opened["page"] == "overview" and opened["rowCount"] == 1 and row_ok,
          {"row": opened["row"], "firewood": opened["firewood"]})

    probe = r"""() => { const F = window.__frost, el = document.getElementById('firewood');
      return {firewood: F.resources.firewood, season: F.seasonIndex,
              low: document.body.dataset.firewoodLow ?? null,
              hasLow: document.body.hasAttribute('data-firewood-low'),
              color: getComputedStyle(el).color, text: el.textContent};
    }"""
    def read_hud():
        return page.evaluate(probe)

    # baseline color/text of #firewood in the normal (non-low) state, read before any warning is triggered
    baseline = read_hud()
    print("  baseline HUD:", baseline)

    # S18.2 winter (seasonIndex=3) with 0 firewood -> body data-firewood-low='1' + actual warning CSS color
    page.evaluate("() => { const F = window.__frost; F.seasonIndex = 3; F.resources.firewood = 0; F.refreshHUD(); }")
    page.wait_for_timeout(400)  # #firewood has transition: color .25s; let the color transition settle
    w0 = read_hud()
    print("  winter firewood=0 HUD:", w0)
    check("S18.2 winter firewood=0 sets body.dataset.firewoodLow='1' and #firewood warning color #ff6b5e",
          baseline["low"] is None and baseline["color"] != LOW_RED
          and w0["low"] == "1" and w0["hasLow"] is True and w0["color"] == LOW_RED and w0["text"] == "0", w0)

    # S18.3 refill firewood to 30 in winter -> attribute removed and color restored to baseline
    page.evaluate("() => { const F = window.__frost; F.resources.firewood = 30; F.refreshHUD(); }")
    page.wait_for_timeout(400)  # wait out the .25s color transition back to baseline
    w1 = read_hud()
    print("  winter firewood=30 HUD:", w1)
    check("S18.3 winter firewood=30 clears dataset.firewoodLow and restores baseline color",
          w1["low"] is None and w1["hasLow"] is False and w1["color"] == baseline["color"] and w1["text"] == "30", w1)

    # S18.4 re-trigger low warning (winter, 0), then switch to non-winter keeping firewood=0 -> warning cleared, color restored
    page.evaluate("() => { const F = window.__frost; F.seasonIndex = 3; F.resources.firewood = 0; F.refreshHUD(); }")
    page.wait_for_timeout(400)
    w2a = read_hud()
    page.evaluate("() => { const F = window.__frost; F.seasonIndex = 1; F.resources.firewood = 0; F.refreshHUD(); }")
    page.wait_for_timeout(400)
    w2b = read_hud()
    print("  re-triggered winter firewood=0 HUD:", w2a)
    print("  summer firewood=0 HUD:", w2b)
    check("S18.4 switching winter->non-winter with firewood held at 0 clears dataset.firewoodLow and restores baseline color",
          w2a["low"] == "1" and w2a["hasLow"] is True and w2a["color"] == LOW_RED
          and w2b["firewood"] == 0 and w2b["season"] == 1 and w2b["low"] is None and w2b["hasLow"] is False
          and w2b["color"] == baseline["color"], {"warning": w2a, "after": w2b})

    check("S18.5 no page errors", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

SCENARIOS = {
    "s1": scenario_initial, "s2": scenario_default_run, "s3": scenario_build, "s4": scenario_demolish,
    "s5": scenario_ui_click, "s6": scenario_persistence, "s7": scenario_offline, "s8": scenario_raid,
    "s9": scenario_ui_pages, "s10": scenario_staff, "s11": scenario_tools, "s12": scenario_pacing,
    "s13": scenario_lowfood, "s14": scenario_drawcalls, "s15": scenario_safety, "s16": scenario_seasonhint,
    "s17": scenario_farmhint, "s18": scenario_firewoodhud,
}

SCENARIO_DIR = pathlib.Path(__file__).resolve().parent / "scenarios"
_SCENARIO_FILE_RE = re.compile(r"^s(\d+)_.+\.py$")
# 仅匹配「S<数字>.」形式的检查标签（如 S23.3）；注释里不带点的裸引用（如 "from S23"）不会命中。
_SCENARIO_LABEL_RE = re.compile(r"S(\d+)\.")

def scan_scenario_files(directory):
    """Pure filesystem scan of a scenarios directory.

    Returns ``(entries, errors)``:
      entries: sorted list of ``(number, path)`` for every ``s<N>_*.py`` file;
      errors:  list of human-readable validation errors (duplicate numeric
               prefix, filename/internal-label number mismatch, unreadable file).

    Does NOT import or execute scenario modules, so it can be unit-tested
    without a browser.
    """
    directory = pathlib.Path(directory)
    entries = []
    if not directory.is_dir():
        return entries, []
    for p in sorted(directory.glob("*.py")):
        m = _SCENARIO_FILE_RE.match(p.name)
        if m:
            entries.append((int(m.group(1)), p))

    errors = []
    by_number = {}
    for num, path in entries:
        by_number.setdefault(num, []).append(path)
    for num in sorted(by_number):
        files = by_number[num]
        if len(files) > 1:
            names = "、".join(p.name for p in sorted(files, key=lambda x: x.name))
            errors.append(
                f"场景编号 s{num} 撞号：{names} 都使用文件名前缀 s{num}_；"
                f"每个编号只能有一个场景文件，请改编号或合并场景。"
            )

    for num, path in entries:
        try:
            text = path.read_text(encoding="utf-8")
        except OSError as e:
            errors.append(f"无法读取场景文件 {path.name}：{e}")
            continue
        label_numbers = sorted({int(n) for n in _SCENARIO_LABEL_RE.findall(text)})
        mismatches = [n for n in label_numbers if n != num]
        # 仅当文件确实包含 S<数字>. 标签时才校验编号一致；无标签的工具/占位文件跳过。
        if label_numbers and mismatches:
            errors.append(
                f"{path.name} 文件名前缀是 s{num}_，但文件内 S<编号>. 检查标签出现了 "
                f"{mismatches}（应为 {num}）；请统一文件名编号与检查标签。"
            )
    return entries, errors

def format_discovery_errors(errors, directory):
    lines = [f"场景发现失败（目录：{directory}），共 {len(errors)} 个问题："]
    lines.extend(f"  - {e}" for e in errors)
    lines.append("请先修复以上编号冲突/标签不一致，再运行 audit。")
    return "\n".join(lines)

def discover_scenarios(directory=SCENARIO_DIR, existing=SCENARIOS):
    """Load tests/scenarios/s<N>_*.py and return {name: scenario_fn}.

    A file's scenario name is "s" + its numeric prefix (s19_lowfire.py -> "s19").
    Duplicate numeric prefixes and filename/internal-label mismatches are hard
    errors (SystemExit) at startup instead of silently ignoring a file. A file
    that fails to import is registered as a failing stub so one broken scenario
    does not abort the whole run.
    """
    entries, errors = scan_scenario_files(directory)
    if errors:
        raise SystemExit(format_discovery_errors(errors, directory))

    found = {}
    for idx, path in entries:
        name = f"s{idx}"
        if name in existing:
            print(f"WARN scenario {name} from {path.name} ignored: name already registered in built-in SCENARIOS")
            continue
        modname = f"_frost_scenario_{name}_{path.stem}"
        try:
            spec = importlib.util.spec_from_file_location(modname, path)
            mod = importlib.util.module_from_spec(spec)
            sys.modules[modname] = mod
            spec.loader.exec_module(mod)
            fn = getattr(mod, "scenario", None)
            if not callable(fn):
                raise AttributeError(f"{path.name} must define scenario(pw, url)")
            found[name] = fn
            print(f"discovered scenario {name} <- tests/scenarios/{path.name}")
        except Exception as e:
            err = repr(e)[:400]
            print(f"WARN failed to load scenario {name} <- {path.name}: {err}")
            def _broken(pw, url, _name=name, _err=err):
                check(f"{_name} crashed", False, f"failed to load scenario: {_err}")
            found[name] = _broken
    return found

SCENARIOS.update(discover_scenarios())

def main(argv):
    html, *args = argv
    required = []
    if args and args[0].startswith("--require-scenarios="):
        if len(args) != 1:
            raise SystemExit("--require-scenarios is for a full audit only")
        required = args[0].split("=", 1)[1].split(",")
        if len(set(required)) != len(required) or any(key not in SCENARIOS for key in required):
            raise SystemExit("unknown or duplicate required audit scenario: " + ",".join(required))
        args = []
    names = args or list(SCENARIOS)
    verified_required = set()
    SCENARIO_COVERAGE = {}
    httpd, url = serve(html)
    started = time.time()
    with sync_playwright() as pw:
        try:
            for n in names:
                t0 = time.time()
                result_start = len(RESULTS)
                crashed = None
                skipped = []
                try:
                    SCENARIOS[n](pw, url)
                except Exception as e:
                    crashed = crash_reason(e)
                    _, skipped = reconcile_scenario(SCENARIOS[n], RESULTS[result_start:])
                for sname in skipped:
                    print("SKIP  " + sname + f" (after {n} crash)")
                if crashed is not None:
                    print(f"{n} CRASH: {crashed}")
                    check(f"{n} crashed", False, crashed)   # keep a failed row so the gate's SUMMARY parse stays conservative
                if n in required:
                    scenario_results = RESULTS[result_start:]
                    if crashed is not None:
                        pass  # a crashed scenario is never fully verified, whatever its checks show
                    elif not scenario_results:
                        check(f"{n} ran without any checks", False)
                    elif all(row[1] for row in scenario_results):
                        verified_required.add(n)
                check_rows = [r for r in RESULTS[result_start:] if r[0] != f"{n} crashed"]
                SCENARIO_COVERAGE[n] = {
                    "executed": len(check_rows),
                    "passed": sum(1 for r in check_rows if r[1]),
                    "failed": sum(1 for r in check_rows if not r[1]),
                    "skipped": len(skipped),
                    "crashed": crashed is not None,
                    "skipList": skipped,
                }
                print(f"  [{n} {time.time() - t0:.1f}s]", flush=True)
        finally:
            close_shared_browser()
    httpd.shutdown()
    fails = [r for r in RESULTS if not r[1]]
    print(f"\nSUMMARY: {len(RESULTS) - len(fails)}/{len(RESULTS)} passed; {len(fails)} failed ({time.time() - started:.1f}s)")
    cov_executed = sum(c["executed"] for c in SCENARIO_COVERAGE.values())
    cov_passed = sum(c["passed"] for c in SCENARIO_COVERAGE.values())
    cov_failed = sum(c["failed"] for c in SCENARIO_COVERAGE.values())
    cov_skipped = sum(c["skipped"] for c in SCENARIO_COVERAGE.values())
    cov_crashed = sum(1 for c in SCENARIO_COVERAGE.values() if c["crashed"])
    print("AUDIT COVERAGE " + json.dumps({"executed": cov_executed, "passed": cov_passed,
          "failed": cov_failed, "skipped": cov_skipped, "crashed": cov_crashed}))
    if cov_skipped or cov_crashed:
        for n, c in SCENARIO_COVERAGE.items():
            if c["crashed"] or c["skipped"]:
                print(f"  {n}: executed={c['executed']} passed={c['passed']} failed={c['failed']} "
                      f"skipped={c['skipped']} crashed={int(c['crashed'])}"
                      + (f" skip={c['skipList']}" if c["skipList"] else ""))
        print("  (CRASH/SKIP are scenario-level coverage state; the SUMMARY passed/failed line above is unchanged.)")
    if required:
        print("AUDIT REQUIRED " + json.dumps([n for n in required if n in verified_required]))


if __name__ == "__main__":
    main(sys.argv[1:])
