"""S37: GameAPI 与浏览器/CLI 同一动作的状态投影一致。

- S37.1: 浏览器内 GameAPI.execute('build gather') + advance(120) 与 Node CLI 走同一状态投影。
- S37.2: 浏览器底层 placeBuilding（浏览器按钮最终调用路径）+ 步进，与 CLI GameAPI 同一动作结果一致。
- S37.3: CLI 对非法 0.06s 步进返回失败且不修改状态文件；浏览器无页面错误。
"""
import json, pathlib, subprocess
from audit import check, open_game, launch

ROOT = pathlib.Path(__file__).resolve().parents[2]
CLI = ROOT / "experiments" / "play-cli.mjs"


def cli(*args):
    r = subprocess.run(["node", str(CLI), *args], cwd=str(ROOT), capture_output=True, text=True)
    return r.returncode, r.stdout, r.stderr


def cli_json(*args):
    code, out, err = cli(*args)
    if code != 0:
        raise RuntimeError(f"CLI failed {args}: {err or out}")
    return json.loads(out)


def scenario(pw, url):
    print("\n=== S37 GameAPI browser / CLI equivalence ===")

    # S37.1 浏览器内 GameAPI 与 CLI 同一动作
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    res = page.evaluate("""() => {
      window.__frost.gameSpeed = 0;
      const api = window.GameAPI;
      const t = api.observe().time;
      const spot = api.sites('gather', 1)[0];
      const built = api.execute({type:'build', building:'gather', x:spot[0], z:spot[1], rot:spot[2]});
      const adv = api.advance(120);
      return {t, spot, built, adv, obs: api.observe()};
    }""")
    check("S37.1a 浏览器 GameAPI 建造与推进成功", res["built"]["ok"] and res["adv"]["ok"], res["built"])

    f1 = "/tmp/s37-browser-api.json"
    for cmd in (["--file", f1, "reset"],):
        cli(*cmd)
    cli_json("--file", f1, "init", "--seed=11")
    if res["t"] > 1e-9:
        cli_json("--file", f1, "advance", f"{res['t']:.2f}")
    spot = res["spot"]
    cli_json("--file", f1, "build", "gather", str(spot[0]), str(spot[1]), str(spot[2]))
    cli_json("--file", f1, "advance", "120")
    cli_obs = cli_json("--file", f1, "observe")["observation"]
    same = json.dumps(cli_obs, sort_keys=True, ensure_ascii=False) == json.dumps(res["obs"], sort_keys=True, ensure_ascii=False)
    check("S37.1b 浏览器 GameAPI 与 CLI 观察投影完全一致", same,
          {"t": res["t"], "browserTime": res["obs"]["time"], "cliTime": cli_obs["time"],
           "browserFood": res["obs"]["resources"]["food"], "cliFood": cli_obs["resources"]["food"]})
    check("S37.1c 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

    # S37.2 浏览器底层 placeBuilding 与 CLI GameAPI 同一动作
    b, ctx = launch(pw)
    page, errs, logs = open_game(ctx, url + "?new=1&seed=11")
    res2 = page.evaluate("""() => {
      window.__frost.gameSpeed = 0;
      const api = window.GameAPI;
      const t = api.observe().time;
      const spot = api.sites('gather', 1)[0];
      const ok = window.__frost.placeBuilding('gather', spot[0], spot[1], spot[2]);
      window.__frost.fast(120);
      return {t, spot, ok, obs: api.observe()};
    }""")
    check("S37.2a 浏览器 placeBuilding 成功", res2["ok"] is True, res2["ok"])
    f2 = "/tmp/s37-browser-place.json"
    cli("--file", f2, "reset")
    cli_json("--file", f2, "init", "--seed=11")
    if res2["t"] > 1e-9:
        cli_json("--file", f2, "advance", f"{res2['t']:.2f}")
    spot2 = res2["spot"]
    cli_json("--file", f2, "build", "gather", str(spot2[0]), str(spot2[1]), str(spot2[2]))
    cli_json("--file", f2, "advance", "120")
    cli_obs2 = cli_json("--file", f2, "observe")["observation"]
    same2 = json.dumps(cli_obs2, sort_keys=True, ensure_ascii=False) == json.dumps(res2["obs"], sort_keys=True, ensure_ascii=False)
    check("S37.2b 浏览器 placeBuilding 路径与 CLI 观察投影完全一致", same2,
          {"t": res2["t"], "browserTime": res2["obs"]["time"], "cliTime": cli_obs2["time"],
           "browserFood": res2["obs"]["resources"]["food"], "cliFood": cli_obs2["resources"]["food"]})
    check("S37.2c 浏览器无页面错误", len(errs) == 0, errs[:3])
    b.close(); ctx.close()

    # S37.3 CLI 非法步进无副作用
    f3 = "/tmp/s37-cli-invalid.json"
    cli("--file", f3, "reset")
    cli_json("--file", f3, "init", "--seed=11")
    before = pathlib.Path(f3).read_text(encoding="utf-8")
    code, out, err = cli("--file", f3, "advance", "0.06")
    after = pathlib.Path(f3).read_text(encoding="utf-8")
    check("S37.3 CLI 拒绝非 0.05 倍数步进且不改状态文件", code != 0 and after == before,
          {"code": code, "unchanged": after == before})
