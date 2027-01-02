#!/usr/bin/env python3
"""Summarize per-tick traces produced by gather-cart-three-factor.mjs --trace=1.

Reproduce traces first:
  node experiments/gather-cart-three-factor.mjs --preset=clean --dispatch=old \
    --only=near-cart-normal --warmup=240 --window=1080 --trace=1 --json=/tmp/trace.json
Then run this script over the directory of trace JSONs.
"""
import argparse, collections, glob, json, math, os


def summarize(path):
    data = json.load(open(path))
    arm = data["arms"][0]
    meta = data["meta"]
    events = arm["trace"]["events"]
    pop = arm["trace"]["popSamples"]
    mstart = (round(pop[0]["t"]) if pop else 0) + meta["warmupSeconds"]
    camp = (arm["campStart"]["x"], arm["campStart"]["z"])

    # Reconstruct camp work spells. A spell begins at toWork, arrives at working,
    # ends when the worker is released (none). Only measurement-window spells count.
    last_deliver = {}
    open_spell = {}
    spells = []
    for e in events:
        if e["type"] == "deliver":
            last_deliver[e["v"]] = e
        elif e["type"] == "camp":
            v = e["v"]
            if e["to"] == "toWork" and e["from"] != "toWork":
                open_spell[v] = {
                    "start": e["t"], "x": e["x"], "z": e["z"], "v": v,
                    "prior": last_deliver.get(v),
                }
            elif e["to"] == "working" and v in open_spell:
                open_spell[v]["arrive"] = e["t"]
            elif e["to"] == "none" and v in open_spell:
                sp = open_spell.pop(v)
                sp["end"] = e["t"]
                spells.append(sp)

    spells = [s for s in spells if s["start"] >= mstart - 0.1 and "arrive" in s]
    walks = [s["arrive"] - s["start"] for s in spells]
    works = [s["end"] - s["arrive"] for s in spells]
    near_start = sum(
        1 for s in spells if math.hypot(s["x"] - camp[0], s["z"] - camp[1]) < 4
    )
    carriers = []
    for s in spells:
        p = s.get("prior")
        if p and s["start"] - p["t"] < 90 and p["source"] == "gather":
            carriers.append(s)
    handoffs = [s for s in carriers if s["start"] - s["prior"]["t"] <= 3.1]

    # allDeliveredFood decomposition. Gather lots with since<measureStart are the
    # warm-up backlog delivered during the window; bread/flour are other active
    # food processors (bakery/mill/hall) that were not isolated out in this save.
    by_src = arm.get("allBySourceKind", {})
    gather_total = 0.0
    bread = 0.0
    flour = 0.0
    wood = 0.0
    for key, amount in by_src.items():
        kind, food_kind, source, _store = key.split("|")
        if source == "gather":
            gather_total += amount
        elif food_kind == "bread":
            bread += amount
        elif kind == "flour" or food_kind == "flour":
            flour += amount
        if kind in ("wood", "firewood") or source in ("lumber", "woodcutter"):
            wood += amount

    first_zero = next((p["t"] for p in pop if p["food"] <= 0.001), None)
    end_t = pop[-1]["t"] if pop else None

    def mean(xs):
        return round(sum(xs) / len(xs), 2) if xs else None

    ps = arm["personSeconds"]
    return {
        "arm": arm["arm"],
        "dispatch": arm["dispatch"],
        "deliveredFood": arm["deliveredFood"],
        "deliveredLots": arm["deliveredLots"],
        "allDeliveredFood": arm["allDeliveredFood"],
        "allDeliveredLots": arm["allDeliveredLots"],
        "allBySourceKind": by_src,
        "allDecomposition": {
            "targetCampNewLots": arm["deliveredFood"],
            "warmupBacklogGatherLotsDeliveredInWindow": round(gather_total - arm["deliveredFood"], 2),
            "otherBread": round(bread, 2),
            "otherFlourIncludingMillAndHall": round(flour, 2),
            "woodOrFirewood": round(wood, 2),
        },
        "ordinaryCarrierSeconds": arm["ordinaryCarrierSeconds"],
        "cartSharePct": arm["cartSharePct"],
        "personSeconds": {k: ps[k] for k in ("work", "walk", "pickup", "deliver", "cartAny")},
        "workSecondsPerBatch": arm["workSecondsPerBatch"],
        "tripStats": arm["tripStats"],
        "popEnd": arm["popEnd"],
        "villagersEnd": arm["villagerCountEnd"],
        "foodStockEnd": arm["foodStockEnd"],
        "popTimeline": [[p["t"], p["villagers"], p["food"]] for p in pop],
        "firstZeroFoodSampleT": first_zero,
        "traceWindowEndT": end_t,
        "campTrace": {
            "spells": len(spells),
            "walkSum": round(sum(walks), 2),
            "workSum": round(sum(works), 2),
            "walkMean": mean(walks),
            "workMean": mean(works),
            "meanCycleWalkPlusWork": round(mean(walks) + mean(works), 2) if walks else None,
            "nearCampStartSpells": near_start,
            "priorGatherDeliveryWithin90s": len(carriers),
            "gatherHandoffWithin3s": len(handoffs),
            "carrierReturnWalkMean": mean([s["arrive"] - s["start"] for s in carriers]),
            "byYear": [
                {
                    "year": y,
                    "spells": sum(1 for s in spells if int((s["start"] - mstart) // 360) == y),
                    "walk": round(sum(s["arrive"] - s["start"] for s in spells
                                      if int((s["start"] - mstart) // 360) == y), 2),
                    "work": round(sum(s["end"] - s["arrive"] for s in spells
                                      if int((s["start"] - mstart) // 360) == y), 2),
                }
                for y in range(3)
            ],
        },
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir", help="directory containing trace JSON files")
    ap.add_argument("--json", help="optional summary JSON output path")
    args = ap.parse_args()
    rows = [summarize(p) for p in sorted(glob.glob(os.path.join(args.dir, "*.json")))]
    # Keep trace dir clean if summary file sits elsewhere; ignore non-trace JSON.
    rows = [r for r in rows if r["arm"]]
    out = {"source": os.path.abspath(args.dir), "arms": rows}
    if args.json:
        text = json.dumps(out, ensure_ascii=False, indent=2)
        open(args.json, "w").write(text + "\n")
    for r in rows:
        c, d = r["campTrace"], r["allDecomposition"]
        print(
            f'{r["arm"]:20s} del={r["deliveredFood"]:3d} all={r["allDeliveredFood"]:3d} '
            f'allBreakdown={d["targetCampNewLots"]}+backlog{d["warmupBacklogGatherLotsDeliveredInWindow"]}'
            f'+bread{d["otherBread"]}+flour{d["otherFlourIncludingMillAndHall"]} '
            f'pop={r["villagersEnd"]}/{r["popEnd"]} spells={c["spells"]} '
            f'walkMean={c["walkMean"]} workMean={c["workMean"]} '
            f'nearStart={c["nearCampStartSpells"]} priorCarrier={c["priorGatherDeliveryWithin90s"]} '
            f'handoff<=3s={c["gatherHandoffWithin3s"]}'
        )


if __name__ == "__main__":
    main()
