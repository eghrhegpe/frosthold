"""Playwright harness for the Frosthold three.js prototype.

Usage: python tests/harness.py <html> [--keep]
Serves the html over http, opens it in headless chromium (SwiftShader WebGL),
collects console/page errors and exposes module-scope state through an
injected `window.__frost` hook (only the served copy is instrumented; the
file on disk is never modified).
"""
import sys, os, threading, functools, http.server, socketserver, json, time, pathlib, atexit, subprocess, shutil

# ---- cross-worktree browser lock -------------------------------------------------------------------------
# Headless Chromium + SwiftShader is CPU-bound: two audits running at the same time on one machine slow each
# other down until the 30 s wait_for_function timeouts fire. Every browser launched through launch() therefore
# takes an exclusive lock file inside the SHARED git common dir (same file for main and every worktree).
# Set FROSTHOLD_BROWSER_LOCK=0 to opt out. FROSTHOLD_BROWSER_LOCK_TIMEOUT changes the wait limit (seconds).
#
# Lock file format (JSON, one line): {"pid", "token", "tag", "cwd", "started"}. Legacy "pid ts tag" lines are
# still parsed for liveness. A held lock refreshes its mtime every few seconds, so the 10 min mtime fallback
# only fires for a frozen/killed holder; release only unlinks the lock carrying this process's own token.
# Waiters register a FIFO ticket beside the lock so a loop of short browser probes cannot repeatedly reacquire
# the lock between another process's 1 s poll attempts and starve a long audit.
_LOCK_FH = None
_LOCK_PATH = None
_LOCK_TOKEN = None
_LOCK_STOP = None
_LOCK_HEARTBEAT = None
_LOCK_TICKET = None
_LOCK_HEARTBEAT_SEC = 5.0
_LOCK_STALE_SEC = 600.0
_LOCK_POLL_SEC = 0.1
_LOCK_TIMEOUT_DEFAULT = 300.0
_LOCK_HOLD_TIMEOUT_DEFAULT = 300.0

def _git_common_dir():
    here = pathlib.Path(__file__).resolve().parent
    try:
        r = subprocess.run(["git", "rev-parse", "--git-common-dir"], cwd=str(here), capture_output=True, text=True, timeout=5)
        if r.returncode == 0 and r.stdout.strip():
            return (here / r.stdout.strip()).resolve()
    except Exception:
        pass
    return here.parent / ".git"

def _pid_alive(pid):
    """Return True/False if the PID's liveness can be determined, None if uncertain."""
    if not isinstance(pid, int) or pid <= 0:
        return None
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            STILL_ACTIVE = 259
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
            k32.OpenProcess.restype = wintypes.HANDLE
            k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
            k32.GetExitCodeProcess.restype = wintypes.BOOL
            k32.CloseHandle.argtypes = [wintypes.HANDLE]
            k32.CloseHandle.restype = wintypes.BOOL
            h = k32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not h:
                # ERROR_INVALID_PARAMETER (87) = no process with this PID; anything else is inconclusive
                return False if ctypes.get_last_error() == 87 else None
            try:
                code = wintypes.DWORD()
                if not k32.GetExitCodeProcess(h, ctypes.byref(code)):
                    return None
                return code.value == STILL_ACTIVE
            finally:
                k32.CloseHandle(h)
        except Exception:
            return None
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except Exception:
        return None

def _parse_lock(raw):
    """Parse a lock file body (JSON or legacy 'pid ts tag') into a dict; None if unreadable/empty."""
    raw = (raw or "").strip()
    if not raw:
        return None
    if raw.startswith("{"):
        try:
            d = json.loads(raw)
            if isinstance(d, dict):
                pid = d.get("pid")
                return {"pid": int(pid) if isinstance(pid, (int, float)) and int(pid) > 0 else None,
                        "token": str(d.get("token") or ""), "tag": str(d.get("tag") or "browser"),
                        "cwd": str(d.get("cwd") or ""), "started": d.get("started")}
        except Exception:
            return None
    parts = raw.split()
    if parts and parts[0].isdigit():
        return {"pid": int(parts[0]), "token": "", "tag": parts[2] if len(parts) > 2 else "browser",
                "cwd": "", "started": None}
    return None

def _read_lock(path):
    try:
        st = path.stat()
        raw = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None, None, None
    return _parse_lock(raw), st, raw

def _lock_holder_dead(lock):
    """True only when the lock file names a PID that is confirmed not running."""
    info, st, _ = _read_lock(lock)
    if not info or not info.get("pid"):
        return False
    if _pid_alive(info["pid"]) is not False:
        return False
    try:
        st2 = lock.stat()
        if (st2.st_ino, st2.st_mtime_ns) != (st.st_ino, st.st_mtime_ns):
            return False  # lock was replaced while we were checking
    except OSError:
        return False
    return True

def _lock_holder_info(lock):
    info, st, _ = _read_lock(lock)
    if not info:
        return "持有者未知"
    parts = [f"pid {info['pid'] or '?'}", f"tag {info.get('tag') or 'browser'}"]
    if info.get("cwd"):
        parts.append(f"cwd {pathlib.Path(info['cwd']).name}")
    if info.get("started"):
        try:
            parts.append(f"已持有 {max(0, int(time.time() - float(info['started'])))}s")
        except Exception:
            pass
    return " · ".join(parts)

def _try_break_stale_lock(lock):
    """Unlink a lock whose holder is confirmed dead or which has had no heartbeat for _LOCK_STALE_SEC.

    Re-checks the exact content/inode before unlinking so a freshly acquired lock from another waiter
    is never deleted by a process that only saw the old stale file.
    """
    info, st, raw = _read_lock(lock)
    if st is None:
        return False
    dead = bool(info and info.get("pid") and _pid_alive(info["pid"]) is False)
    if not (dead or time.time() - st.st_mtime > _LOCK_STALE_SEC):
        return False
    try:
        st2 = lock.stat()
        if (st2.st_ino, st2.st_mtime_ns) != (st.st_ino, st.st_mtime_ns):
            return False
        if lock.read_text(encoding="utf-8", errors="replace") != raw:
            return False
        lock.unlink()
        return True
    except OSError:
        return False

def _queue_dir(lock):
    return lock.parent / (lock.name + ".queue")

def _make_ticket(queue, token, tag):
    queue.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({"pid": os.getpid(), "token": token, "tag": tag,
                          "started": round(time.time(), 3)}, ensure_ascii=False) + "\n"
    for _ in range(100):
        name = f"{time.time_ns():020d}-{os.getpid()}-{os.urandom(4).hex()}.ticket"
        ticket = queue / name
        try:
            fd = os.open(str(ticket), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            try:
                os.write(fd, payload.encode("utf-8"))
            finally:
                os.close(fd)
            return ticket
        except FileExistsError:
            continue
    raise RuntimeError(f"无法在 {queue} 创建浏览器锁排队票")

def _ticket_pid(ticket):
    parts = ticket.name.split("-")
    if len(parts) >= 2 and parts[1].isdigit():
        return int(parts[1])
    return None

def _live_tickets(lock):
    queue = _queue_dir(lock)
    try:
        entries = sorted(queue.iterdir(), key=lambda p: p.name)
    except OSError:
        return []
    now = time.time(); live = []
    for entry in entries:
        if entry.suffix != ".ticket":
            continue
        try:
            st = entry.stat()
        except OSError:
            continue
        pid = _ticket_pid(entry)
        dead = pid is not None and _pid_alive(pid) is False
        if dead or now - st.st_mtime > _LOCK_STALE_SEC:
            try:
                entry.unlink()
            except OSError:
                pass
            continue
        live.append(entry)
    return live

def _remove_ticket(ticket):
    if ticket is None:
        return
    try:
        ticket.unlink(missing_ok=True)
    except OSError:
        pass

def _start_lock_heartbeat(lock, token):
    global _LOCK_STOP, _LOCK_HEARTBEAT
    stop = threading.Event()
    def beat():
        while not stop.wait(_LOCK_HEARTBEAT_SEC):
            try:
                info, _, _ = _read_lock(lock)
                if not info or info.get("token") != token:
                    return  # lock was replaced; never touch another process's file
                os.utime(lock, None)
            except OSError:
                return
    thread = threading.Thread(target=beat, name="frosthold-browser-lock-heartbeat", daemon=True)
    thread.start()
    _LOCK_STOP, _LOCK_HEARTBEAT = stop, thread

def acquire_browser_lock(timeout=None, hold_timeout=None):
    """Block until this process owns the single browser slot. Returns a release() callable.

    Waiting has two distinguishable phases, both capped at 300 s by default:
    - queue wait: this ticket is behind older live tickets (fair FIFO queue);
    - holder wait: this ticket is head and the current Chromium holder has not released the lock yet.
    `FROSTHOLD_BROWSER_LOCK_TIMEOUT` is the backward-compatible total cap; the two phases can be tuned with
    `FROSTHOLD_BROWSER_LOCK_QUEUE_TIMEOUT` and `FROSTHOLD_BROWSER_LOCK_HOLD_TIMEOUT` (seconds).
    """
    global _LOCK_FH, _LOCK_PATH, _LOCK_TOKEN, _LOCK_TICKET
    if os.environ.get("FROSTHOLD_BROWSER_LOCK", "1").strip() in ("0", "false", "off"):
        return lambda: None
    if _LOCK_FH is not None:
        return release_browser_lock
    if timeout is None:
        try:
            timeout = float(os.environ.get("FROSTHOLD_BROWSER_LOCK_TIMEOUT", str(_LOCK_TIMEOUT_DEFAULT)))
        except ValueError:
            timeout = _LOCK_TIMEOUT_DEFAULT
    if hold_timeout is None:
        try:
            hold_timeout = float(os.environ.get("FROSTHOLD_BROWSER_LOCK_HOLD_TIMEOUT", str(timeout)))
        except ValueError:
            hold_timeout = timeout
    lock = pathlib.Path(os.environ["FROSTHOLD_BROWSER_LOCK_PATH"]) if os.environ.get("FROSTHOLD_BROWSER_LOCK_PATH") \
        else _git_common_dir() / "frosthold-browser.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    tag = os.environ.get("FROSTHOLD_LOCK_TAG") or pathlib.Path(sys.argv[0]).stem or "browser"
    token = f"{os.getpid()}-{time.time_ns()}-{os.urandom(4).hex()}"
    payload = json.dumps({"pid": os.getpid(), "token": token, "tag": tag,
                          "cwd": os.getcwd(), "started": round(time.time(), 3)}, ensure_ascii=False) + "\n"
    queue = _queue_dir(lock)
    ticket = _make_ticket(queue, token, tag)
    t0 = time.time(); announced_at = 0.0
    # First moment this ticket reached the front of the queue; queue waits and active-holder waits are
    # reported separately so a busy machine does not look like a stuck Chromium run.
    head_since = None
    acquired = False
    try:
        while True:
            try:
                os.utime(ticket, None)
            except OSError:
                ticket = _make_ticket(queue, token, tag)
            tickets = _live_tickets(lock)
            if not ticket.exists():
                ticket = _make_ticket(queue, token, tag)
                tickets = _live_tickets(lock)
            head = tickets[0] if tickets else None
            is_head = head is None or head == ticket
            if is_head and head_since is None:
                head_since = time.time()
            elif not is_head:
                head_since = None
            if is_head:
                try:
                    fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                    try:
                        os.write(fd, payload.encode("utf-8"))
                    finally:
                        os.close(fd)
                    acquired = True
                    break
                except FileExistsError:
                    # stale lock (dead holder / crashed process / >10 min without heartbeat) gets broken so it
                    # cannot block everyone
                    _try_break_stale_lock(lock)
            now = time.time()
            pos = tickets.index(ticket) + 1 if ticket in tickets else len(tickets) + 1
            queue_wait = max(0.0, (head_since if head_since is not None else now) - t0)
            holder_wait = max(0.0, now - head_since) if head_since is not None else 0.0
            queue_limit = min(timeout, float(os.environ.get("FROSTHOLD_BROWSER_LOCK_QUEUE_TIMEOUT", str(timeout))) or timeout)
            if pos > 1:
                timed_out = now - t0 > queue_limit
                phase = "queue"
            else:
                timed_out = (now - t0 > timeout) or (holder_wait > hold_timeout)
                phase = "holder"
            if timed_out:
                holder = _lock_holder_info(lock)
                if phase == "queue":
                    msg = (f"浏览器测试排队等待超时：排在 {pos} 位，已排队 {now - t0:.1f}s，"
                           f"当前持有者（{holder}）；锁文件 {lock}。")
                else:
                    msg = (f"浏览器测试等待执行时段超时：已排队 {queue_wait:.1f}s，"
                           f"等待当前持有者 {holder_wait:.1f}s（{holder}）；锁文件 {lock}。")
                err = TimeoutError(msg + " 可在确认无其它 Chromium 后删除该锁文件。")
                err.phase = phase
                err.queue_position = pos
                err.queue_wait_s = round(queue_wait, 3)
                err.holder_wait_s = round(holder_wait, 3)
                err.holder = holder
                raise err
            if announced_at == 0.0 or now - announced_at > 30.0:
                wait_kind = "排队" if pos > 1 else "等待持有者释放"
                print(f"  [browser-lock] {wait_kind}（{_lock_holder_info(lock)}），"
                      f"排队第 {pos} 位，已等 {int(now - t0)}s（排队 {queue_wait:.0f}s / 锁等待 {holder_wait:.0f}s，"
                      f"最多 {timeout:g}s）…", flush=True)
                announced_at = now
            time.sleep(_LOCK_POLL_SEC)
    finally:
        _remove_ticket(ticket)
    _LOCK_FH, _LOCK_PATH, _LOCK_TOKEN, _LOCK_TICKET = True, lock, token, ticket
    _start_lock_heartbeat(lock, token)
    atexit.register(release_browser_lock)
    return release_browser_lock

def release_browser_lock():
    global _LOCK_FH, _LOCK_PATH, _LOCK_TOKEN, _LOCK_STOP, _LOCK_HEARTBEAT, _LOCK_TICKET
    lock, token, stop, ticket = _LOCK_PATH, _LOCK_TOKEN, _LOCK_STOP, _LOCK_TICKET
    if stop is not None:
        stop.set()
    _LOCK_FH = _LOCK_PATH = _LOCK_TOKEN = _LOCK_STOP = _LOCK_HEARTBEAT = _LOCK_TICKET = None
    _remove_ticket(ticket)
    if lock is None or token is None:
        return
    try:
        info, _, _ = _read_lock(lock)
        if info and info.get("token") == token:
            lock.unlink(missing_ok=True)
    except OSError:
        pass

HOOK = r"""
window.__frost = {
  get resources(){return resources},
  get buildings(){return buildings},
  get villagers(){return villagers},
  get grid(){return grid},
  get treePositions(){return treePositions},
  get removedForest(){return removedForest},
  get clearedRock(){return clearedRock},
  get excavations(){return excavations},
  get deliveries(){return deliveries},
  get groundLots(){return groundLots},
  get workOptions(){return workOptions},
  get mode(){return mode},
  get p2(){return p2},
  get rotation(){return rotation}, set rotation(v){rotation=v},
  get gameSpeed(){return gameSpeed}, set gameSpeed(v){gameSpeed=v},
  get gameTime(){return gameTime},
  get seasonIndex(){return seasonIndex}, set seasonIndex(v){seasonIndex=v},
  get seasonTime(){return seasonTime}, set seasonTime(v){seasonTime=v},
  get SEASON_YIELD(){return SEASON_YIELD},
  get clearTreeWood(){return CLEAR_TREE_WOOD},
  get year(){return year},
  get raid(){return raid},
  get raidTimer(){return raidTimer}, set raidTimer(v){raidTimer=v},
  get popTimer(){return popTimer}, set popTimer(v){popTimer=v},
  get effects(){return effects},
  get activePage(){return activePage},
  get preview(){return preview},
  get selected(){return selected},
  get scene(){return scene}, get world(){return world}, get worldMeta(){return WORLD}, get worldBoot(){return WORLD_BOOT}, get spatialDiagnostics(){return worldSpatialDiagnostics}, get camera(){return camera},
  get lesson(){return lesson}, get challengeActive(){return first30}, get lessonPaused(){return lessonPaused}, get roadJobs(){return roadJobs},
  get lessonPlans(){return lessonPlans}, get saveSlot(){return saveSlot},
  attachChallengeTask, detachChallengeTask, lessonOrder, lessonPending, cleanChallengeQuery, lessonSpot,
  placeBlockReason, spaceCompatReason, newWorld, switchWorld, deleteWorld, listWorlds, resetCurrentWorld,
  get renderer(){return renderer}, get controls(){return controls},
  setMode, placeBuilding, canPlace, footprintCells, cellAt, findPath, inspect, renderPage, seedBuild, buildGroups, buildingFact, siteOverviewModel, productionObjectModel,
  pave, roadLand, roadQuote, roadPath, cancelRoadJobAt, roadPriceWood, roadPriceStone, demolishTilesQuote, applyDemolishTiles, demolishBuildingCore, buildingDemolishWoodRefund,
  refreshHUD, save, load, makePreview, siteApproach, stockpileApproach, reservedWood,
  moveAlongPath, stepVillagers, stepWorld, nearestJob, sendVillager,
  foodCap, popCap, spawnVillager, getHomeSpots, assignIdle, releaseVillager, clearRaid, productionTargets,
  fast(seconds, dt){dt=dt||0.05;const n=Math.round(seconds/dt);for(let i=0;i<n;i++)stepWorld(dt);return gameTime},
  step(dt){stepWorld(dt||0.05)},
  snapshot(){return {
    t:gameTime, resources:{...resources}, food:resources.food, wood:resources.wood, stone:resources.stone,
    pop:villagers.length, mode, season:seasonIndex, year, raid:!!raid,
    buildings:buildings.map(b=>({type:b.type,x:b.x,z:b.z,rot:b.rot,progress:b.progress,stage:b.stage,
      obstacles:b.obstacles?b.obstacles.length:0,obstacleIndex:b.obstacleIndex||0,
      req:b.materialsRequired,del:b.materialsDelivered,transit:b.materialsInTransit,
      workers:b.workers.length,dworkers:(b.deliveryWorkers||[]).length,active:b.active,staff:b.staffLimit})),
    villagers:villagers.map(v=>({state:v.state,job:v.job?v.job.type||'site':null,carry:v.carry||null,
      x:+v.x.toFixed(2),z:+v.z.toFixed(2),retryAt:v.retryAt||0})),
    removedForest:removedForest.size, clearedRock:clearedRock.size, excavations:excavations.length
  }},
  howMany(predName){return document.querySelectorAll(predName).length}
};
"""

_VENDOR_DIR = pathlib.Path(__file__).resolve().parent / "vendor"
_CDN_THREE = "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js"
_CDN_ADDONS = "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"

def instrument(html_path):
    html = pathlib.Path(html_path).read_text(encoding="utf-8")
    # Tests run against a vendored Three.js copy when present: cloud jsDelivr fetches can take ~30 s and
    # make cold browser contexts time out. Production build/template still points at the CDN.
    if (_VENDOR_DIR / "three.module.js").is_file():
        html = html.replace(_CDN_THREE, "/__vendor/three.module.js").replace(_CDN_ADDONS, "/__vendor/addons/")
    marker = "</script></body></html>"
    idx = html.rfind(marker)
    assert idx != -1, "end marker not found"
    return html[:idx] + HOOK + html[idx:]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def do_GET(self):
        # 模板里的 /__frost-report 是 WebGL 诊断信标；测试静态服务器只返回 204，避免控制台 404 噪声。
        if self.path.startswith("/__frost-report"):
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()

def serve(html_path):
    html = instrument(html_path)
    tmpdir = pathlib.Path(html_path).resolve().parent / "_serve"
    tmpdir.mkdir(exist_ok=True)
    if _VENDOR_DIR.is_dir():
        shutil.copytree(_VENDOR_DIR, tmpdir / "__vendor", dirs_exist_ok=True)
    name = pathlib.Path(html_path).stem + ".html"
    (tmpdir / name).write_text(html, encoding="utf-8")
    handler = functools.partial(Quiet, directory=str(tmpdir))
    class _ThreadedServer(socketserver.ThreadingTCPServer):
        allow_reuse_address = True
        daemon_threads = True
    httpd = _ThreadedServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{port}/{name}"

def find_chrome():
    if os.name == "nt":
        root = pathlib.Path(os.environ.get("USERPROFILE", "")) / "AppData/Local/ms-playwright"
        for pat in ["chromium-*/chrome-win64/chrome.exe", "chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"]:
            hits = sorted(root.glob(pat))
            if hits:
                return str(hits[-1])
        return None
    # Linux/macOS: Playwright's browsers path (the cached build may differ from the driver's pinned one),
    # then system Chromium/Chrome binaries.
    roots = []
    if os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
        roots.append(pathlib.Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"]))
    roots += [pathlib.Path.home() / ".cache" / "ms-playwright", pathlib.Path("/opt/vm/preinstall/ms-playwright")]
    for root in roots:
        for pat in ["chromium-*/chrome-linux*/chrome", "chromium_headless_shell-*/chrome-headless-shell-linux*/chrome-headless-shell"]:
            hits = sorted(root.glob(pat))
            if hits:
                return str(hits[-1])
    for cand in ("/usr/local/bin/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/opt/browser/chrome"):
        if os.access(cand, os.X_OK):
            return cand
    return None

import platform

_BASE_GL_ARGS = ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-sandbox"]
# Windows/x86 CI 一直走 angle+swiftshader；aarch64 proot（手机 Ubuntu）上该后端配合页面的
# backdrop-filter 会导致 WebGL 创建失败（复现见 _GL_PROBE），所以按平台排序并逐个探测回退。
_LAUNCH_CANDIDATES = [
    ["--use-gl=angle", "--use-angle=swiftshader"] + _BASE_GL_ARGS,
    ["--use-gl=angle", "--use-angle=swiftshader-webgl"] + _BASE_GL_ARGS,
    ["--disable-gpu", "--disable-gpu-sandbox"],
]
if platform.system() == "Linux" and platform.machine().lower() in ("aarch64", "arm64"):
    _LAUNCH_CANDIDATES[0], _LAUNCH_CANDIDATES[1] = _LAUNCH_CANDIDATES[1], _LAUNCH_CANDIDATES[0]

# A bare canvas getContext("webgl2") can succeed while a page that composites a
# backdrop-filter panel still fails to create its GL context (observed on ARM
# Android proot + ANGLE swiftshader). Probe with the same shape as the game HUD.
_GL_PROBE = ("<style>#g{position:fixed;inset:0}.p{background:rgba(14,27,34,.91);"
             "backdrop-filter:blur(12px);position:absolute;top:8px;left:8px}</style>"
             "<div id='g'></div><div class='p'>x</div>")

def _gl_probe_ok(browser):
    try:
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        page.set_content(_GL_PROBE)
        ok = page.evaluate("""() => {
          const c = document.createElement('canvas'); c.width = 1280; c.height = 800;
          document.getElementById('g').appendChild(c);
          return !!c.getContext('webgl2', {alpha:false, antialias:true, powerPreference:'high-performance'});
        }""")
        page.close()
        return bool(ok)
    except Exception:
        return False

def launch(pw, width=1280, height=800):
    acquire_browser_lock()
    exe = find_chrome()
    browser = None
    tried = []
    for args in _LAUNCH_CANDIDATES:
        try:
            b = pw.chromium.launch(headless=True, executable_path=exe, args=args)
        except Exception as e:
            tried.append(f"{args[-2] if len(args) > 2 else args[0]}: launch error {e}")
            continue
        if _gl_probe_ok(b):
            browser = b
            break
        tried.append(f"{args[1] if len(args) > 1 else args[0]}: no WebGL context")
        b.close()
    if browser is None:
        release_browser_lock()
        raise RuntimeError("headless Chromium 无法提供 WebGL 上下文；尝试: " + " | ".join(tried))
    browser.on("disconnected", lambda *_: release_browser_lock())   # also releases when py stops without close()
    ctx = browser.new_context(viewport={"width": width, "height": height})
    return browser, ctx

if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    html_path = sys.argv[1]
    out_png = sys.argv[2] if len(sys.argv) > 2 else None
    httpd, url = serve(html_path)
    with sync_playwright() as pw:
        browser, ctx = launch(pw)
        page = ctx.new_page()
        logs, errors = [], []
        page.on("console", lambda m: logs.append(f"[{m.type}] {m.text}"))
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(url, wait_until="load", timeout=60000)
        try:
            page.wait_for_function("() => window.__frost && document.getElementById('loading').classList.contains('hide')", timeout=30000)
        except Exception as e:
            print("WAIT FAIL:", e)
        page.wait_for_timeout(1500)
        print("URL:", url)
        print("CONSOLE:", json.dumps(logs, ensure_ascii=False, indent=1))
        print("ERRORS:", json.dumps(errors, ensure_ascii=False, indent=1))
        snap = page.evaluate("() => window.__frost ? window.__frost.snapshot() : null")
        print("SNAPSHOT:", json.dumps(snap, ensure_ascii=False, indent=1)[:4000])
        print("FPS:", page.evaluate("() => document.body.dataset.fps || null"))
        if out_png:
            page.screenshot(path=out_png)
            print("screenshot ->", out_png)
        browser.close()
    httpd.shutdown()
