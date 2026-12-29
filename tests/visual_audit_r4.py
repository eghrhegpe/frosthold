#!/usr/bin/env python3
"""R4 real-browser visual audit for Frosthold.

This script is intentionally read-only with respect to production code: it only
uses the injected ``window.__frost`` test hook, Playwright DOM inspection, and
temporary in-page style/state setup.  It does not modify src/, golden.json,
REPORT.md, or the built HTML.

Usage:
    FROSTHOLD_BROWSER_LOCK_TIMEOUT=600 python3 tests/visual_audit_r4.py
"""
from __future__ import annotations

import json
import os
import pathlib
import subprocess
import sys
import time
import traceback
from typing import Any

from playwright.sync_api import Page, Playwright, sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
HTML = ROOT / "frosthold-threejs.html"
OUT = ROOT / "_analysis" / "visual-r4"
OUT.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(HERE))
from harness import find_chrome, launch, serve  # noqa: E402

CHROME = find_chrome()
CHROME_VERSION = ""
if CHROME:
    try:
        CHROME_VERSION = subprocess.check_output(
            [CHROME, "--version"], text=True, stderr=subprocess.STDOUT, timeout=5
        ).strip()
    except Exception:
        CHROME_VERSION = "version lookup failed"

METRICS: dict[str, Any] = {"chrome": CHROME, "chromeVersion": CHROME_VERSION, "viewports": {}}
ERRORS: list[dict[str, str]] = []
SHOTS: list[str] = []


def shot(page: Page, name: str, element: str | None = None) -> str:
    path = OUT / name
    if element:
        page.locator(element).first.screenshot(path=str(path))
    else:
        page.screenshot(path=str(path))
    SHOTS.append(name)
    print(f"  screenshot: {name}")
    return str(path)


def caption(page: Page, text: str) -> None:
    page.evaluate(
        """(text) => {
            let el = document.getElementById('auditCaption');
            if (!el) {
                el = document.createElement('div');
                el.id = 'auditCaption';
                el.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);'
                    + 'z-index:3000;pointer-events:none;background:rgba(12,22,26,.88);'
                    + 'color:#ffe9b8;border:1px solid #d8b86a;border-radius:999px;'
                    + 'padding:7px 14px;font:700 13px system-ui,sans-serif;white-space:nowrap;';
                document.body.appendChild(el);
            }
            el.textContent = text;
        }""",
        text,
    )


def open_game(pw: Playwright, browser, width: int, height: int, mobile: bool):
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1)
    page = ctx.new_page()
    page.on("pageerror", lambda e: ERRORS.append({"viewport": f"{width}x{height}", "type": "pageerror", "text": str(e)}))
    page.on(
        "console",
        lambda m: ERRORS.append(
            {"viewport": f"{width}x{height}", "type": f"console:{m.type}", "text": m.text}
        )
        if m.type in ("error", "warning")
        else None,
    )
    page.on(
        "response",
        lambda r: ERRORS.append(
            {"viewport": f"{width}x{height}", "type": f"http:{r.status}", "text": r.url}
        )
        if r.status >= 400
        else None,
    )
    httpd, url = serve(str(HTML))
    page.goto(url, wait_until="load", timeout=60000)
    page.wait_for_function(
        "() => window.__frost && document.getElementById('loading').classList.contains('hide')",
        timeout=30000,
    )
    page.evaluate("() => { window.__frost.gameSpeed = 0; }")
    page.wait_for_timeout(900)
    if mobile:
        page.evaluate(
            """() => {
                const p = document.getElementById('pagePanel');
                if (p && p.classList.contains('open')) p.classList.remove('open');
            }"""
        )
    return httpd, ctx, page


def setup_rich_overview(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const F = window.__frost;
            F.gameSpeed = 0;
            F.resources.wood = 126;
            F.resources.stone = 58;
            F.resources.firewood = 0;
            F.resources.food = 8;
            F.resources.rawGrain = 36;
            F.resources.health = 18;
            F.resources.happiness = 22;
            F.resources.clothes = 3;
            F.resources.leather = 5;
            F.resources.tools = 12;
            F.resources.ore = 7;
            F.deliveries.clothes = 3;
            F.deliveries.leather = 8;
            F.deliveries.tools = 10;
            const ft = F.resources.foodTypes || {};
            ft.grain = 2; ft.vegetable = 3; ft.protein = 1; ft.fruit = 2;
            F.seasonIndex = 3;
            F.seasonTime = 45;
            if (!Array.isArray(F.resources.eventLog)) F.resources.eventLog = [];
            if (!F.resources.eventLog.some(e => e && e.type === 'frost_warning')) {
                F.resources.eventLog.push({year:1,season:3,type:'frost_warning',amount:4,secondsLeft:8});
            }
            const panel = document.getElementById('pagePanel');
            panel.classList.add('open');
            document.querySelector('[data-page="overview"]').click();
            F.renderPage();
            return {
                year: F.year, season: F.seasonIndex, food: F.resources.food,
                rawGrain: F.resources.rawGrain, pop: F.villagers.length,
                buildings: F.buildings.map(b => ({type:b.type,x:b.x,z:b.z,progress:b.progress,active:b.active}))
            };
        }"""
    )


def overview_metrics(page: Page, label: str) -> dict[str, Any]:
    data = page.evaluate(
        """() => {
            const panel = document.getElementById('pagePanel');
            const content = document.getElementById('pageContent');
            const rect = el => {
                const r = el.getBoundingClientRect();
                return {x:+r.x.toFixed(1), y:+r.y.toFixed(1), w:+r.width.toFixed(1), h:+r.height.toFixed(1),
                        right:+r.right.toFixed(1), bottom:+r.bottom.toFixed(1)};
            };
            const overflow = [];
            for (const el of content.querySelectorAll('*')) {
                const r = el.getBoundingClientRect();
                if (r.width <= 0 || r.height <= 0) continue;
                const cs = getComputedStyle(el);
                const horizontal = el.scrollWidth - el.clientWidth;
                const vertical = el.scrollHeight - el.clientHeight;
                if (horizontal > 3 && /(auto|scroll|hidden|clip)/.test(cs.overflowX)) {
                    overflow.push({tag:el.tagName, cls:el.className, text:(el.innerText||'').slice(0,100),
                        horizontal:+horizontal.toFixed(1), clientWidth:el.clientWidth, scrollWidth:el.scrollWidth,
                        overflowX:cs.overflowX, rect:rect(el)});
                }
                if (vertical > 3 && /(hidden|clip)/.test(cs.overflowY) && el.children.length <= 3) {
                    overflow.push({tag:el.tagName, cls:el.className, text:(el.innerText||'').slice(0,100),
                        vertical:+vertical.toFixed(1), clientHeight:el.clientHeight, scrollHeight:el.scrollHeight,
                        overflowY:cs.overflowY, rect:rect(el)});
                }
                if (r.right > window.innerWidth + 2 || r.left < -2) {
                    overflow.push({tag:el.tagName, cls:el.className, text:(el.innerText||'').slice(0,100),
                        viewportOverflow:true, rect:rect(el)});
                }
            }
            const diag = [...content.querySelectorAll('.pageSection')].filter(el =>
                /口粮诊断|福祉原因分解|衣物与裁缝|工具\\/皮革台账|食物构成|矿冶与工具|狩猎与皮革/.test(el.textContent)
            ).map(el => {
                const cs = getComputedStyle(el);
                return {text:el.textContent.trim().slice(0,500), rect:rect(el),
                    scrollWidth:el.scrollWidth, clientWidth:el.clientWidth,
                    scrollHeight:el.scrollHeight, clientHeight:el.clientHeight,
                    whiteSpace:cs.whiteSpace, overflowWrap:cs.overflowWrap, wordBreak:cs.wordBreak};
            });
            const buildbar = document.getElementById('buildbar');
            const br = buildbar ? buildbar.getBoundingClientRect() : null;
            return {
                viewport:{w:innerWidth,h:innerHeight},
                panel:{...rect(panel), scrollTop:panel.scrollTop, scrollHeight:panel.scrollHeight, clientHeight:panel.clientHeight},
                content:{...rect(content), scrollTop:content.scrollTop, scrollHeight:content.scrollHeight, clientHeight:content.clientHeight},
                overflow, diagnostics:diag,
                buildbar: buildbar ? {
                    rect: br && {x:+br.x.toFixed(1),y:+br.y.toFixed(1),w:+br.width.toFixed(1),h:+br.height.toFixed(1),bottom:+br.bottom.toFixed(1)},
                    scrollWidth:buildbar.scrollWidth, clientWidth:buildbar.clientWidth,
                    buttons:[...buildbar.querySelectorAll('button')].map(b=>({text:b.textContent.trim(), disabled:b.disabled,
                        rect:rect(b)})),
                } : null,
            };
        }"""
    )
    METRICS["viewports"][label] = data
    return data


def reset_panel_inline(page: Page) -> None:
    page.evaluate(
        """() => {
            const panel = document.getElementById('pagePanel');
            const content = document.getElementById('pageContent');
            panel.removeAttribute('style');
            content.removeAttribute('style');
        }"""
    )


def expand_panel_for_full_shot(page: Page) -> None:
    page.evaluate(
        """() => {
            const panel = document.getElementById('pagePanel');
            const content = document.getElementById('pageContent');
            panel.style.position = 'fixed';
            panel.style.top = '8px';
            panel.style.left = '8px';
            panel.style.right = '8px';
            panel.style.bottom = 'auto';
            panel.style.width = 'auto';
            panel.style.maxHeight = 'none';
            panel.style.height = 'auto';
            panel.style.overflow = 'visible';
            panel.style.display = 'block';
            content.style.overflow = 'visible';
            content.style.maxHeight = 'none';
            content.style.height = 'auto';
            content.style.flex = 'none';
            panel.scrollTop = 0;
            content.scrollTop = 0;
        }"""
    )
    page.wait_for_timeout(250)


def find_and_build_world(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const F = window.__frost;
            F.gameSpeed = 0;
            F.resources.wood = 300; F.resources.stone = 200; F.resources.ore = 30; F.resources.leather = 10;
            function find(type, radius=10) {
                const candidates = [];
                for (let x=-radius; x<=radius; x++) for (let z=-radius; z<=radius; z++) {
                    if (F.canPlace(type,x,z,0)) {
                        const d = Math.hypot(x,z);
                        candidates.push({x,z,d});
                    }
                }
                candidates.sort((a,b)=>a.d-b.d);
                return candidates[0] || null;
            }
            const out = {};
            for (const type of ['blacksmith','mill','tailor']) {
                const spot = find(type, 11);
                if (!spot) { out[type] = {placed:false, reason:'no valid spot'}; continue; }
                const ok = F.placeBuilding(type, spot.x, spot.z, 0, true);
                const b = F.buildings[F.buildings.length-1];
                if (ok && b) {
                    b.progress = 1; b.stage = 'done'; b.materialsDelivered = b.materialsRequired || 0;
                    b.active = true;
                    if (b.site) b.site.visible = false;
                    b.mesh.visible = true; b.mesh.scale.set(1,1,1);
                    b.mesh.traverse(o => { if (o.userData && o.userData.stage === 'roof') o.visible = true; });
                }
                out[type] = {placed:!!ok, x:spot.x, z:spot.z, progress:b?.progress, workers:b?.workers.length};
            }
            // Ensure three distinct villagers and place one at each visual work station.
            while (F.villagers.length < 3) F.spawnVillager();
            const targets = F.buildings.filter(b => ['hall','blacksmith','mill'].includes(b.type) && b.progress >= 1);
            targets.forEach((b,i) => {
                const v = F.villagers[i];
                if (!v) return;
                v.readyAt = 0; v.job = {type:b.type}; v.state = 'working'; v.wait = 0; v.path = [];
                const a = i * Math.PI * 2 / 3 + .4;
                v.x = b.x + Math.cos(a) * 1.15;
                v.z = b.z + Math.sin(a) * 1.15;
                if (v.mesh) {
                    v.mesh.position.set(v.x, b.mesh.position.y, v.z);
                }
                b.workers = [v];
                b.active = true;
            });
            const pts = targets.map(b=>({x:b.x,z:b.z}));
            const cx = pts.reduce((s,p)=>s+p.x,0)/Math.max(1,pts.length);
            const cz = pts.reduce((s,p)=>s+p.z,0)/Math.max(1,pts.length);
            const radius = Math.max(3, ...pts.map(p=>Math.hypot(p.x-cx,p.z-cz)));
            const dist = Math.max(9, radius*2.15);
            F.controls.target.set(cx, 0, cz);
            F.camera.position.set(cx + dist*.72, dist*.62, cz + dist*.92);
            F.controls.update();
            return {out, targets:targets.map(b=>({type:b.type,x:b.x,z:b.z,workers:b.workers.length,active:b.active})),
                camera:{x:F.camera.position.x,y:F.camera.position.y,z:F.camera.position.z}, center:{cx,cz}};
        }"""
    )


def world_fx_state(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const F = window.__frost;
            const points = [];
            F.scene.traverse(o => {
                if (!o.isPoints || !o.geometry?.attributes?.position) return;
                const arr = o.geometry.attributes.position.array;
                let alive = 0;
                for (let i = 1; i < arr.length; i += 3) if (arr[i] > -90) alive++;
                points.push({
                    visible: o.visible, count: o.geometry.attributes.position.count, alive,
                    opacity: o.material?.opacity, size: o.material?.size,
                });
            });
            const buildings = F.buildings.filter(b => ['hall','blacksmith','mill'].includes(b.type)).map(b => {
                let wheel = null;
                if (b.type === 'mill') {
                    wheel = b.mesh.children.find(c => Math.abs(c.position.x - .86) < .02 && Math.abs(c.position.y - .62) < .02);
                }
                return {
                    type:b.type, active:b.active, progress:b.progress,
                    workerStates:b.workers.map(v=>v.state),
                    wheelRotationX: wheel ? +wheel.rotation.x.toFixed(3) : null,
                    childCount:b.mesh.children.length,
                };
            });
            return {points, buildings};
        }"""
    )


def set_world_state(page: Page, working: bool) -> None:
    page.evaluate(
        """(working) => {
            const F = window.__frost;
            for (const b of F.buildings) {
                if (!['hall','blacksmith','mill'].includes(b.type)) continue;
                b.active = working;
                for (const v of b.workers) {
                    v.state = working ? 'working' : 'idle';
                    if (!working) { v.job = null; v.path = []; }
                }
            }
        }""",
        working,
    )


def frame_building_close(page: Page, building_type: str, y: float = 1.5, distance: float = 3.4) -> dict[str, Any]:
    return page.evaluate(
        """({type,y,distance}) => {
            const F = window.__frost;
            const b = F.buildings.find(x => x.type === type && x.progress >= 1);
            if (!b) return {ok:false};
            F.controls.target.set(b.x, y, b.z);
            F.camera.position.set(b.x + distance*.72, y + distance*.42, b.z + distance*.86);
            F.controls.update();
            return {ok:true,x:b.x,z:b.z};
        }""",
        {"type": building_type, "y": y, "distance": distance},
    )


def restore_world_camera(page: Page, camera: dict[str, Any]) -> None:
    page.evaluate(
        """(c) => {
            const F = window.__frost;
            F.controls.target.set(c.center.cx, 0, c.center.cz);
            F.camera.position.set(c.camera.x, c.camera.y, c.camera.z);
            F.controls.update();
        }""",
        camera,
    )


def frame_tailor(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const F = window.__frost;
            const b = F.buildings.find(x => x.type === 'tailor' && x.progress >= 1);
            if (!b) return {ok:false};
            const v = F.villagers[0];
            if (v) {
                v.readyAt = 0; v.job = {type:'tailor'}; v.state='working'; v.wait=0; v.path=[];
                v.x = b.x + .9; v.z = b.z + .9;
                if (v.mesh) v.mesh.position.set(v.x, b.mesh.position.y, v.z);
                b.workers = [v];
            }
            b.active = true;
            F.controls.target.set(b.x, .65, b.z);
            F.camera.position.set(b.x + 3.7, 2.9, b.z + 4.3);
            F.controls.update();
            return {ok:true,x:b.x,z:b.z,workers:b.workers.length};
        }"""
    )


def trigger_yearbook(page: Page, rich_events: bool = True) -> dict[str, Any]:
    return page.evaluate(
        """(rich) => {
            const F = window.__frost;
            F.gameSpeed = 0;
            F.resources.firewood = 30;
            F.resources.health = 85;
            F.resources.happiness = 85;
            F.resources.yearbookShownYear = 1;
            if (rich) {
                F.resources.eventLog = [
                    {year:1,season:0,type:'villager_grew',pop:5,food:7,firewood:29},
                    {year:1,season:3,type:'frost_warning',amount:4,secondsLeft:8},
                    {year:1,season:2,type:'merchant_offer',amount:2},
                    {year:1,season:3,type:'merchant_trade',costKey:'leather',cost:2,amount:12},
                ];
            }
            F.seasonIndex = 3;
            F.seasonTime = 89.5;
            F.fast(2, .05);
            return {year:F.year, season:F.seasonIndex, marker:F.resources.yearbookShownYear,
                modal:!!document.querySelector('#yearbookModal.show'),
                title:document.querySelector('#yearbookModal h2')?.textContent || null};
        }""",
        rich_events,
    )


def trigger_merchant(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => {
            const F = window.__frost;
            F.gameSpeed = 0;
            F.seasonIndex = 2;
            F.seasonTime = 12;
            F.resources.leather = 3;
            F.resources.tools = 1;
            F.resources.food = 100;
            F.resources.foodTypes = Object.assign(F.resources.foodTypes || {}, {grain:30,vegetable:30,protein:20,fruit:20});
            F.step(.05);
            F.renderPage();
            return {
                year:F.year, season:F.seasonIndex, seasonTime:F.seasonTime,
                offer:F.resources.almanac?.offer || null,
                buttons:[...document.querySelectorAll('#pageContent [data-almanac-action]')].map(b=>({
                    action:b.dataset.almanacAction, text:b.textContent.trim(), disabled:b.disabled
                }))
            };
        }"""
    )


def run_viewport(pw: Playwright, browser, width: int, height: int, mobile: bool) -> None:
    label = "mobile" if mobile else "desktop"
    httpd, ctx, page = open_game(pw, browser, width, height, mobile)
    try:
        # ---- overview: natural viewport, scrolled bottom, then fully expanded panel ----
        setup = setup_rich_overview(page)
        page.wait_for_timeout(700)
        metrics = overview_metrics(page, f"{label}-top")
        shot(page, f"{label}-01-overview-top.png")

        if mobile:
            page.evaluate("() => { const c=document.getElementById('pageContent'); c.scrollTop=c.scrollHeight; }")
            page.wait_for_timeout(500)
            shot(page, f"{label}-02-overview-bottom.png")

        expand_panel_for_full_shot(page)
        shot(page, f"{label}-03-overview-full.png", "#pagePanel")
        metrics["fullPanel"] = page.evaluate(
            """() => {
                const p=document.getElementById('pagePanel');
                return {w:p.scrollWidth,h:p.scrollHeight,rect:p.getBoundingClientRect().toJSON()};
            }"""
        )

        # ---- real world: working smoke/wheel, then stopped comparison ----
        reset_panel_inline(page)
        page.evaluate("() => document.getElementById('pageClose').click()")
        page.wait_for_timeout(300)
        world = find_and_build_world(page)
        page.wait_for_timeout(1600)
        caption(page, "工作中：铁匠铺/议事厅烟囱冒烟，水车轮转动")
        page.wait_for_timeout(1400)
        fx_working = world_fx_state(page)
        shot(page, f"{label}-04-world-working.png")

        frame_building_close(page, "blacksmith", y=1.55, distance=3.0)
        page.wait_for_timeout(1900)
        shot(page, f"{label}-04b-smoke-close.png")
        frame_building_close(page, "mill", y=.85, distance=2.7)
        page.wait_for_timeout(1300)
        shot(page, f"{label}-04c-wheel-close-a.png")
        page.wait_for_timeout(650)
        shot(page, f"{label}-04d-wheel-close-b.png")
        restore_world_camera(page, world)
        page.wait_for_timeout(300)

        set_world_state(page, False)
        caption(page, "已停工：烟囱不再产生新烟，水车轮停止")
        page.wait_for_timeout(4200)
        fx_stopped = world_fx_state(page)
        shot(page, f"{label}-05-world-stopped.png")
        metrics["fxWorking"] = fx_working
        metrics["fxStopped"] = fx_stopped

        # ---- tailor built world and overview line ----
        tailor = frame_tailor(page)
        page.wait_for_timeout(700)
        caption(page, "裁缝铺建成：成衣挂架/缝制桌")
        shot(page, f"{label}-06-tailor-world.png")
        if not mobile:
            page.evaluate(
                """() => {
                    const bar = document.getElementById('buildbar');
                    const btn = [...bar.querySelectorAll('button')].find(b => /裁缝铺/.test(b.textContent));
                    if (btn) btn.scrollIntoView({inline:'center', block:'nearest'});
                }"""
            )
            page.wait_for_timeout(350)
            shot(page, f"{label}-06b-buildbar-tailor.png")

        page.evaluate(
            """() => {
                const p=document.getElementById('pagePanel');
                p.classList.remove('open');
                document.querySelector('[data-page="overview"]').click();
            }"""
        )
        page.wait_for_timeout(500)
        expand_panel_for_full_shot(page)
        shot(page, f"{label}-07-tailor-overview.png", "#pagePanel")

        # ---- yearbook modal triggered by real winter->spring edge ----
        page.evaluate("() => { const p=document.getElementById('pagePanel'); p.classList.remove('open'); }")
        yb = trigger_yearbook(page, rich_events=True)
        page.wait_for_selector("#yearbookModal.show", timeout=5000)
        page.wait_for_timeout(500)
        shot(page, f"{label}-08-yearbook.png")
        metrics["yearbook"] = yb

        # ---- merchant / almanac live announcement ----
        page.evaluate("() => document.querySelector('#yearbookModal [data-yb-close]')?.click()")
        page.wait_for_timeout(300)
        merchant = trigger_merchant(page)
        page.evaluate(
            """() => {
                const p = document.getElementById('pagePanel');
                p.classList.remove('open');
                document.querySelector('[data-page="overview"]').click();
            }"""
        )
        page.wait_for_timeout(500)
        if mobile:
            # Keep announcement in the natural scrolling panel; capture top and full.
            shot(page, f"{label}-09-almanac-top.png")
            expand_panel_for_full_shot(page)
            shot(page, f"{label}-10-almanac-full.png", "#pagePanel")
        else:
            shot(page, f"{label}-09-almanac.png")
            expand_panel_for_full_shot(page)
            shot(page, f"{label}-10-almanac-full.png", "#pagePanel")
        metrics["merchant"] = merchant
        metrics["world"] = world
        metrics["tailor"] = tailor

        # Mobile intentionally uses bottom navigation instead of the desktop buildbar.
        if mobile:
            reset_panel_inline(page)
            page.evaluate("() => document.getElementById('pageClose').click()")
            page.wait_for_timeout(400)
            frame_tailor(page)
            page.wait_for_timeout(500)
            shot(page, f"{label}-11-tailor-world-nav.png")
            metrics["mobileWorldNav"] = page.evaluate(
                """() => ({
                    bottom:document.getElementById('bottom').getBoundingClientRect().toJSON(),
                    navButtons:[...document.querySelectorAll('#navPages button')].map(b=>({
                        text:b.textContent.trim(), active:b.classList.contains('active'),
                        rect:b.getBoundingClientRect().toJSON()
                    }))
                })"""
            )
            page.click('[data-page="build"]')
            page.wait_for_timeout(500)
            shot(page, f"{label}-12-build-catalog.png")
            try:
                page.click('[data-mobile-tool="tailor"]', timeout=3000)
                page.wait_for_timeout(400)
                shot(page, f"{label}-13-tailor-detail.png")
            except Exception as exc:
                ERRORS.append({"viewport": label, "type": "mobile_tailor_detail", "text": repr(exc)})
            metrics["mobileBuildCatalog"] = page.evaluate(
                """() => {
                    const panel=document.getElementById('pagePanel');
                    const tailor=[...panel.querySelectorAll('button')].find(b=>/裁缝铺/.test(b.textContent));
                    return {
                        panelOpen:panel.classList.contains('open'),
                        panelRect:panel.getBoundingClientRect().toJSON(),
                        tailor:tailor?{text:tailor.textContent.trim(),disabled:tailor.disabled,rect:tailor.getBoundingClientRect().toJSON()}:null,
                        scrollHeight:document.getElementById('pageContent').scrollHeight,
                        clientHeight:document.getElementById('pageContent').clientHeight
                    };
                }"""
            )
    except Exception as exc:
        ERRORS.append({"viewport": label, "type": "audit_exception", "text": repr(exc), "trace": traceback.format_exc()})
        try:
            shot(page, f"{label}-ERROR.png")
        except Exception:
            pass
    finally:
        ctx.close()
        httpd.shutdown()


def main() -> int:
    if not HTML.exists():
        print(f"missing built HTML: {HTML}; run node build.mjs first", file=sys.stderr)
        return 2
    started = time.time()
    with sync_playwright() as pw:
        browser, _ = launch(pw, 1280, 800)
        try:
            run_viewport(pw, browser, 1280, 800, False)
            run_viewport(pw, browser, 390, 844, True)
        finally:
            browser.close()
    METRICS["elapsedSec"] = round(time.time() - started, 1)
    METRICS["errors"] = ERRORS
    METRICS["screenshots"] = SHOTS
    (OUT / "audit-metrics.json").write_text(json.dumps(METRICS, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n{len(SHOTS)} screenshots in {OUT}")
    print(f"errors/warnings collected: {len(ERRORS)}")
    for e in ERRORS:
        print(f"  [{e['type']}] {e['text'][:300]}")
    return 0 if SHOTS else 1


if __name__ == "__main__":
    raise SystemExit(main())
