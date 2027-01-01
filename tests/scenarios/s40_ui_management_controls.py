"""S40: Phase B/P1 剩余管理控件的真实浏览器点击与 CLI 动作序列等价。

S38 覆盖 build/priority/pause/removal/work:haul；本场景补齐：
- 检查面板：岗位 +/-（setStaff）、农田自动（setFieldAuto）、停产线 +（setStopAt）、
  作物品种（setFieldCrop）、暂停/恢复播种（setFallow）、护林采伐开关（setForestOption）、
  补种树种（setForestSpecies）；
- 居民快捷页：全图职业上限（setRoleCap）。
准备阶段用 GameAPI 调同一真实建造/推进规则搭好木屋、劈柴场和两块农田，随后每个管理动作都由
真实 DOM 点击触发，最后比较完整 observe() 投影与原生存档。场景编号顺延为 S40（S39 已被桥梁场景占用）。
"""
import json, pathlib, subprocess
from audit import check, open_game, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]
CLI = ROOT / "experiments" / "play-cli.mjs"


def cli_json(*args):
    r = subprocess.run(["node", str(CLI), *args], cwd=str(ROOT), capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"CLI failed {args}: {r.stderr or r.stdout}")
    return json.loads(r.stdout)


def legal_current(page, action_type, building_id=None, **extra):
    return page.evaluate("""([type, id, extra]) => {
      const acts = window.GameAPI.legalActions().actions;
      return acts.find(a => a.type === type && (id == null || a.buildingId === id) &&
        Object.entries(extra).every(([k, v]) => a[k] === v)) || null;
    }""", [action_type, building_id, extra])


def inspect_building(page, bid):
    page.evaluate("(id) => { const F = window.__frost; F.inspect(F.buildings.find(b => b.id === id)); }", bid)
    page.wait_for_timeout(120)


def main(pw, url):
    print("\n=== S40 remaining management controls: real UI clicks vs CLI action ledger ===")
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    if page.locator('#pageClose').is_visible():
        page.click('#pageClose'); page.wait_for_timeout(120)

    t0 = page.evaluate("() => { window.__frost.gameSpeed = 0; return window.GameAPI.observe().time; }")
    setup = page.evaluate("""() => {
      const F = window.__frost, api = window.GameAPI;
      for (const a of [
        {type:'build', building:'woodcutter', x:4, z:2, rot:0},
        {type:'build', building:'plot', x:0, z:4, rot:0},
        {type:'build', building:'plot', x:1, z:4, rot:0},
      ]) { const r = api.execute(a); if (!r.ok) throw new Error('setup build: ' + r.error); }
      const adv = api.advance(300); if (!adv.ok) throw new Error('setup advance: ' + adv.error);
      const by = t => F.buildings.find(b => b.type === t && b.progress >= 1);
      const lumber = by('lumber'), wc = by('woodcutter');
      const plots = F.buildings.filter(b => b.type === 'plot' && b.x >= 0 && b.z === 4);
      if (!lumber || !wc || plots.length < 2) throw new Error('setup incomplete');
      return {t: api.observe().time, lumberId: lumber.id, wcId: wc.id, plotId: plots[0].id, plot2Id: plots[1].id};
    }""")
    lumber_id, wc_id, plot_id = setup["lumberId"], setup["wcId"], setup["plotId"]
    actions = []

    # 1) 检查面板：岗位上限 −（setStaff）
    inspect_building(page, lumber_id)
    before = legal_current(page, "setStaff", lumber_id)["current"]
    page.click("#siteMinus"); page.wait_for_timeout(120)
    after = legal_current(page, "setStaff", lumber_id)["current"]
    check("S40.1 检查面板岗位−真实点击走 GameAPI setStaff", after == before - 1,
          {"buildingId": lumber_id, "before": before, "after": after})
    actions.append({"type": "setStaff", "buildingId": lumber_id, "limit": after})

    # 2) 检查面板：护林采伐开关（setForestOption）
    inspect_building(page, lumber_id)
    before_cut = legal_current(page, "setForestOption", lumber_id, key="cut")["current"]
    page.click("#forestCut"); page.wait_for_timeout(120)
    after_cut = legal_current(page, "setForestOption", lumber_id, key="cut")["current"]
    check("S40.2 检查面板采伐开关真实点击走 GameAPI setForestOption", after_cut is (not before_cut),
          {"before": before_cut, "after": after_cut})
    actions.append({"type": "setForestOption", "buildingId": lumber_id, "key": "cut", "enabled": after_cut})

    # 3) 检查面板：补种树种（setForestSpecies）
    inspect_building(page, lumber_id)
    before_sp = legal_current(page, "setForestSpecies", lumber_id)["current"]
    page.click("#forestPine"); page.wait_for_timeout(120)
    after_sp = legal_current(page, "setForestSpecies", lumber_id)["current"]
    check("S40.3 检查面板补种树种真实点击走 GameAPI setForestSpecies",
          before_sp == "oak" and after_sp == "pine", {"before": before_sp, "after": after_sp})
    actions.append({"type": "setForestSpecies", "buildingId": lumber_id, "species": after_sp})

    # 4) 检查面板：库存停产线 +（setStopAt），需先展开“数据”区
    inspect_building(page, wc_id)
    page.click("#siteData"); page.wait_for_timeout(120)
    page.click("#targetPlus"); page.wait_for_timeout(120)
    after_target = legal_current(page, "setStopAt", wc_id)["current"]
    check("S40.4 检查面板停产线+真实点击走 GameAPI setStopAt",
          isinstance(after_target, (int, float)) and after_target > 0, {"buildingId": wc_id, "stopAt": after_target})
    actions.append({"type": "setStopAt", "buildingId": wc_id, "value": after_target})

    # 5) 农田：作物品种（setFieldCrop）
    inspect_building(page, plot_id)
    before_crop = legal_current(page, "setFieldCrop", plot_id)["current"]
    page.click("#cropBeans"); page.wait_for_timeout(120)
    after_crop = legal_current(page, "setFieldCrop", plot_id)["current"]
    check("S40.5 检查面板作物品种真实点击走 GameAPI setFieldCrop",
          before_crop == "barley" and after_crop == "beans", {"before": before_crop, "after": after_crop})
    actions.append({"type": "setFieldCrop", "buildingId": plot_id, "crop": after_crop})

    # 6) 农田：暂停播种（setFallow）
    inspect_building(page, plot_id)
    page.click("#siteData"); page.wait_for_timeout(120)
    page.click("#siteSow"); page.wait_for_timeout(120)
    after_fallow = legal_current(page, "setFallow", plot_id)["current"]
    check("S40.6 检查面板暂停播种真实点击走 GameAPI setFallow", after_fallow is True,
          {"buildingId": plot_id, "allFallow": after_fallow})
    actions.append({"type": "setFallow", "buildingId": plot_id, "fallow": True})

    # 7) 农田：岗位 −（setStaff）后自动（setFieldAuto）
    inspect_building(page, plot_id)
    before_staff = legal_current(page, "setStaff", plot_id)["current"]
    page.click("#siteMinus"); page.wait_for_timeout(120)
    after_staff = legal_current(page, "setStaff", plot_id)["current"]
    manual = legal_current(page, "setFieldAuto", plot_id)["current"]
    check("S40.7 检查面板农田岗位−真实点击走 GameAPI setStaff",
          after_staff == before_staff - 1 and manual is True,
          {"before": before_staff, "after": after_staff, "manual": manual})
    actions.append({"type": "setStaff", "buildingId": plot_id, "limit": after_staff})
    page.click("#siteAuto"); page.wait_for_timeout(120)
    auto_after = legal_current(page, "setFieldAuto", plot_id)["current"]
    check("S40.8 检查面板农田自动真实点击走 GameAPI setFieldAuto", auto_after is False,
          {"manual": auto_after})
    actions.append({"type": "setFieldAuto", "buildingId": plot_id})

    # 9) 居民快捷页：全图职业上限（setRoleCap）
    page.click('[data-page="people"]'); page.wait_for_timeout(180)
    page.click('[data-quick="farm"]'); page.wait_for_timeout(150)
    cap_before = legal_current(page, "setRoleCap", role="farm")["current"]
    page.locator('[data-action="cap:farm:-1"]').click(); page.wait_for_timeout(150)
    cap_after = legal_current(page, "setRoleCap", role="farm")["current"]
    check("S40.9 居民页职业上限−真实点击走 GameAPI setRoleCap",
          isinstance(cap_after, int) and (cap_before is None or cap_after == cap_before - 1),
          {"before": cap_before, "after": cap_after})
    actions.append({"type": "setRoleCap", "role": "farm", "limit": cap_after})

    browser = page.evaluate("""() => {
      const F = window.__frost, api = window.GameAPI;
      F.save();
      return {obs: JSON.parse(JSON.stringify(api.observe())), saved: JSON.parse(localStorage.getItem(F.saveSlot))};
    }""")

    # CLI 走同一准备与动作序列（新增 fieldauto/species 命令也在这里被真实调用）
    f = "/tmp/s40-cli.json"
    cli_json("--file", f, "reset", ok=False) if False else None
    subprocess.run(["node", str(CLI), "--file", f, "reset"], cwd=str(ROOT), capture_output=True, text=True)
    cli_json("--file", f, "init", "--seed=11")
    if t0 > 1e-9:
        cli_json("--file", f, "advance", f"{t0:.2f}")
    wc = cli_json("--file", f, "build", "woodcutter", "4", "2", "0")["result"]["buildingId"]
    p1 = cli_json("--file", f, "build", "plot", "0", "4", "0")["result"]["buildingId"]
    p2 = cli_json("--file", f, "build", "plot", "1", "4", "0")["result"]["buildingId"]
    cli_json("--file", f, "advance", "300")
    check("S40.10 CLI 准备建筑编号与浏览器一致", (wc, p1, p2) == (wc_id, plot_id, setup["plot2Id"]),
          {"browser": [lumber_id, wc_id, plot_id, setup["plot2Id"]], "cli": [wc, p1, p2]})
    for a in actions:
        t = a["type"]
        if t == "setStaff": cli_json("--file", f, "staff", str(a["buildingId"]), str(a["limit"]))
        elif t == "setForestOption": cli_json("--file", f, "forest", str(a["buildingId"]), a["key"], "on" if a["enabled"] else "off")
        elif t == "setForestSpecies": cli_json("--file", f, "species", str(a["buildingId"]), a["species"])
        elif t == "setStopAt": cli_json("--file", f, "stopat", str(a["buildingId"]), str(a["value"]))
        elif t == "setFieldCrop": cli_json("--file", f, "crop", str(a["buildingId"]), a["crop"])
        elif t == "setFallow": cli_json("--file", f, "fallow", str(a["buildingId"]), "on" if a["fallow"] else "off")
        elif t == "setFieldAuto": cli_json("--file", f, "fieldauto", str(a["buildingId"]))
        elif t == "setRoleCap": cli_json("--file", f, "rolecap", a["role"], str(a["limit"]))
        else: raise RuntimeError("unknown action " + t)
    cli_obs = cli_json("--file", f, "observe")["observation"]
    same_obs = json.dumps(cli_obs, sort_keys=True, ensure_ascii=False) == json.dumps(browser["obs"], sort_keys=True, ensure_ascii=False)
    obs_diff = []
    if not same_obs:
        for k in sorted(set(cli_obs) | set(browser["obs"])):
            if json.dumps(cli_obs.get(k), sort_keys=True, ensure_ascii=False) != json.dumps(browser["obs"].get(k), sort_keys=True, ensure_ascii=False):
                obs_diff.append({"key": k, "browser": browser["obs"].get(k), "cli": cli_obs.get(k)})
    check("S40.11 浏览器真实管理控件动作与 CLI 完整 observe 投影一致", same_obs,
          {"actions": len(actions), "browserTime": browser["obs"]["time"], "cliTime": cli_obs["time"], "diff": obs_diff[:2]})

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
    save_diff = []
    if not same_save:
        for k in sorted(set(bs) | set(cs)):
            if json.dumps(bs.get(k), sort_keys=True, ensure_ascii=False) != json.dumps(cs.get(k), sort_keys=True, ensure_ascii=False):
                save_diff.append(k)
    check("S40.12 浏览器真实管理控件动作与 CLI 原生存档一致（忽略 savedAt/world.id）", same_save,
          {"diffKeys": save_diff[:5]})
    check("S40.13 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()


scenario = main
