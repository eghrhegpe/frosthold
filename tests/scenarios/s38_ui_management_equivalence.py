"""S38: Phase B3 浏览器真实按钮动作与 CLI 动作序列的状态投影/存档等价。

浏览器侧全部通过真实 UI 入口：
- 建造卡片 + 地图点击建采集小屋和护林小屋；
- 检查面板按钮调优先级、暂停、恢复、拆除；
- 建筑管理页切换自动搬运；
CLI 侧执行同一动作序列，比较完整 observe() 投影与去掉随机字段后的存档。
"""
import json, pathlib, subprocess
from audit import check, open_game, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]
CLI = ROOT / "experiments" / "play-cli.mjs"


def cli(*args, ok=True):
    r = subprocess.run(["node", str(CLI), *args], cwd=str(ROOT), capture_output=True, text=True)
    if ok and r.returncode != 0:
        raise RuntimeError(f"CLI failed {args}: {r.stderr or r.stdout}")
    return r


def cli_json(*args):
    r = cli(*args, ok=False)
    if r.returncode != 0:
        raise RuntimeError(f"CLI failed {args}: {r.stderr or r.stdout}")
    return json.loads(r.stdout)


def choose_build_card(page, key, category):
    on_build = page.evaluate("""() => document.getElementById('pagePanel').classList.contains('open') && document.querySelector('#navPages [data-page=\"build\"]').classList.contains('active')""")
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
        raise RuntimeError(f"找不到建造卡片 {key}")
    card.click()
    page.wait_for_timeout(150)


def visible_site(page, building, limit=16):
    cands = page.evaluate("""([type, lim]) => {
      const F = window.__frost, r = F.renderer.domElement.getBoundingClientRect();
      const V = F.camera.position.constructor;
      const out = [];
      for (const [x, z, rot] of window.GameAPI.sites(type, lim)) {
        const tile = F.grid.find(t => t && Math.round(t.wx) === x && Math.round(t.wz) === z);
        if (!tile) continue;
        // 偶数宽深建筑（采集小屋/护林小屋 2×2）锚点就在世界整数中心；点在格心会落在取整边界上。
        const v = new V(x, 0, z).project(F.camera);
        const sx = r.left + (v.x + 1) / 2 * r.width;
        const sy = r.top + (1 - v.y) / 2 * r.height;
        if (sx > 440 && sx < 1230 && sy > 175 && sy < 685) out.push({x, z, rot, sx, sy});
      }
      return out;
    }""", [building, limit])
    if not cands:
        raise RuntimeError(f"屏幕上没有 {building} 可见合法选址")
    return cands[0]


def click_build(page, building, category):
    spot = visible_site(page, building)
    before_ids = page.evaluate("() => window.__frost.buildings.map(b => b.id)")
    choose_build_card(page, building, category)
    if page.evaluate("() => document.getElementById('pagePanel').classList.contains('open')"):
        page.click('#pageClose'); page.wait_for_timeout(120)
    if page.locator('#closeInspect').is_visible():
        page.click('#closeInspect'); page.wait_for_timeout(120)
    page.mouse.click(spot["sx"], spot["sy"])
    page.wait_for_timeout(250)
    after = page.evaluate("""(before) => {
      const b = window.__frost.buildings.filter(b => !before.includes(b.id)).at(-1);
      return b ? {id:b.id, type:b.type, x:b.x, z:b.z, rot:b.rot} : null;
    }""", before_ids)
    if not after:
        info = page.evaluate("""([type, sx, sy]) => {
          const F = window.__frost;
          return {mode: document.body.dataset.buildMode, selected: F.selected ? F.selected.type : null,
                  wood: F.resources.wood, count: F.buildings.filter(b => b.type === type).length,
                  hit: (document.elementFromPoint(sx, sy) || {}).id || (document.elementFromPoint(sx, sy) || {}).tagName,
                  status: document.getElementById('status')?.textContent};
        }""", [building, spot["sx"], spot["sy"]])
        raise RuntimeError(f"真实地图点击未建成 {building}: spot={spot} info={info}")
    return after


def main(pw, url):
    print("\n=== S38 Phase B3 UI buttons / CLI management equivalence ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose')
        page.wait_for_timeout(150)
    t = page.evaluate("""() => { window.__frost.gameSpeed = 0; return window.GameAPI.observe().time; }""")

    # 1) 建造卡片 + 地图点击：采集小屋
    gather = click_build(page, "gather", "forest")
    check("S38.1 浏览器建造卡片+地图点击走 GameAPI 建成采集小屋", gather["type"] == "gather", gather)

    # 推进到采集小屋完工（检查面板的生产按钮只在完工建筑上显示）
    page.evaluate("() => window.GameAPI.advance(300)")
    done = page.evaluate("(id) => { const b = window.__frost.buildings.find(b => b.id === id); return b ? b.progress : null; }", gather["id"])
    check("S38.1b 采集小屋推进后已完工", done is not None and done >= 1, done)

    # 2) 检查面板：优先级、暂停、恢复
    page.evaluate("""(id) => { const F = window.__frost; F.inspect(F.buildings.find(b => b.id === id)); }""", gather["id"])
    page.wait_for_timeout(120)
    page.click("#sitePriority [data-priority=\"2\"]"); page.wait_for_timeout(120)
    p_after = page.evaluate("(id) => window.__frost.buildings.find(b => b.id === id).priority", gather["id"])
    page.click("#siteToggle"); page.wait_for_timeout(120)
    a1 = page.evaluate("(id) => window.__frost.buildings.find(b => b.id === id).active", gather["id"])
    page.click("#siteToggle"); page.wait_for_timeout(120)
    a2 = page.evaluate("(id) => window.__frost.buildings.find(b => b.id === id).active", gather["id"])
    check("S38.2 检查面板按钮通过 GameAPI 改优先级/暂停/恢复", p_after == 2 and a1 is False and a2 is True,
          {"priority": p_after, "paused": a1, "resumed": a2})

    # 3) 建筑管理页：自动搬运开关
    page.click('[data-page="build"]'); page.wait_for_timeout(150)
    haul_btn = page.locator('[data-action="work:haul"]')
    if not haul_btn.count() and page.locator('#toolMore').is_visible():
        page.click('#toolMore'); page.wait_for_timeout(150)
    before_haul = page.evaluate("() => window.__frost.workOptions.haul")
    haul_btn.first.click(); page.wait_for_timeout(120)
    after_haul = page.evaluate("() => window.__frost.workOptions.haul")
    check("S38.3 建筑管理页按钮通过 GameAPI 切换自动搬运", after_haul == (not before_haul),
          {"before": before_haul, "after": after_haul})

    # 4) 再建护林小屋并通过检查面板拆除
    lumber = click_build(page, "lumber", "forest")
    page.evaluate("""(id) => { const F = window.__frost; F.inspect(F.buildings.find(b => b.id === id)); }""", lumber["id"])
    page.wait_for_timeout(120)
    page.click("#openRemoval"); page.wait_for_timeout(120)
    page.click("#demolish"); page.wait_for_timeout(180)
    lumber_gone = page.evaluate("(id) => !window.__frost.buildings.some(b => b.id === id)", lumber["id"])
    check("S38.4 检查面板拆除按钮通过 GameAPI 移除护林小屋", lumber_gone, {"removed": lumber["id"]})

    browser = page.evaluate("""() => {
      const api = window.GameAPI;
      window.__frost.save();
      return {obs: JSON.parse(JSON.stringify(api.observe())), saved: JSON.parse(localStorage.getItem(window.__frost.saveSlot))};
    }""")

    # CLI 同一动作序列
    f = "/tmp/s38-cli.json"
    cli("--file", f, "reset", ok=False)
    cli_json("--file", f, "init", "--seed=11")
    if t > 1e-9:
        cli_json("--file", f, "advance", f"{t:.2f}")
    g = cli_json("--file", f, "build", "gather", str(gather["x"]), str(gather["z"]), str(gather["rot"]))
    gid = g["result"]["buildingId"]
    cli_json("--file", f, "advance", "300")
    cli_json("--file", f, "priority", str(gid), "2")
    cli_json("--file", f, "pause", str(gid))
    cli_json("--file", f, "resume", str(gid))
    cli_json("--file", f, "work", "haul", "on" if after_haul else "off")
    l = cli_json("--file", f, "build", "lumber", str(lumber["x"]), str(lumber["z"]), str(lumber["rot"]))
    cli_json("--file", f, "demolish", str(l["result"]["buildingId"]))
    cli_obs = cli_json("--file", f, "observe")["observation"]

    same_obs = json.dumps(cli_obs, sort_keys=True, ensure_ascii=False) == json.dumps(browser["obs"], sort_keys=True, ensure_ascii=False)
    obs_diff = []
    if not same_obs:
        for k in sorted(set(cli_obs) | set(browser["obs"])):
            if json.dumps(cli_obs.get(k), sort_keys=True, ensure_ascii=False) != json.dumps(browser["obs"].get(k), sort_keys=True, ensure_ascii=False):
                obs_diff.append({"key": k, "browser": browser["obs"].get(k), "cli": cli_obs.get(k)})
    check("S38.5 浏览器真实 UI 动作与 CLI 完整 observe 投影一致", same_obs,
          {"t": t, "browserTime": browser["obs"]["time"], "cliTime": cli_obs["time"],
           "browserBuildings": len(browser["obs"]["buildings"]), "cliBuildings": len(cli_obs["buildings"]),
           "diff": obs_diff[:2]})

    # 用 CLI 状态文件的动作账本重放并导出原生存档，比较浏览器与无头存档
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
    r = subprocess.run(["node", "--input-type=module", "-e", script, f], cwd=str(ROOT), capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("CLI save replay failed: " + (r.stderr or r.stdout))
    cli_saved = json.loads(r.stdout)
    bs, cs = dict(browser["saved"]), dict(cli_saved)
    bs.pop("savedAt", None); cs.pop("savedAt", None)
    bs.get("world", {}).pop("id", None); cs.get("world", {}).pop("id", None)
    same_save = json.dumps(cs, sort_keys=True, ensure_ascii=False) == json.dumps(bs, sort_keys=True, ensure_ascii=False)
    check("S38.6 浏览器真实 UI 动作与 CLI 原生存档一致（忽略 savedAt/world.id）", same_save,
          {"browserKeys": sorted(bs.keys()), "cliKeys": sorted(cs.keys())})
    check("S38.7 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()


scenario = main
