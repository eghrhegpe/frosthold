"""Interpret already executed native saves/results; no simulation or policy changes."""
import hashlib,json,math,pathlib,sys,statistics
base=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else '../population20-evidence')
result=[]
for f in sorted(base.glob('seed-*-*-result.json')):
 x=json.loads(f.read_text());seed,mode=x['seed'],x['mode'];p=f'seed-{seed}-{mode}'
 start=json.loads((base/(p+'-branch-start.arcd.json')).read_text())
 final=json.loads((base/(p+'-final.arcd.json')).read_text())
 prior={e['id'] for e in start['resources'].get('eventLog',[])}
 entries={}
 for snap in sorted(base.glob(p+'-year-*.arcd.json'))+[base/(p+'-final.arcd.json')]:
  raw=json.loads(snap.read_text())
  for e in raw['resources'].get('eventLog',[]):
   if e['id'] not in prior:
    if e['id'] in entries and entries[e['id']]!=e:raise ValueError('native ledger ID changed')
    entries[e['id']]=e
 start_max=max(prior,default=0);end_max=max((e['id'] for e in final['resources'].get('eventLog',[])),default=start_max)
 complete=set(entries)==set(range(start_max+1,end_max+1))
 unique_counts={}
 for e in entries.values():unique_counts[e['type']]=unique_counts.get(e['type'],0)+1
 adverse=sum(unique_counts.get(k,0) for k in ['food_empty','firewood_empty_winter','villager_left'])
 status='stable30' if x['final']['pop']>=30 and x['completed30Winters']>0 and not adverse and not x['popLossObserved'] and x['final']['health']>=80 and x['stable30Since'] is not None and complete else 'not_stable30'
 # Rates are 5-second sampled worker-state occupancy, not per-tick or transport path durations.
 samples=x['samples'];den=sum(r['pop'] for r in samples)
 labor={k:round(sum(r['labor'][k] for r in samples)/den*100,2) for k in ['working','traveling','idle','settling']}
 annual=[]
 for a,b in zip(x['periods'],x['periods'][1:]):
  delta={k:round((b['deliveries'].get(k,0) or 0)-(a['deliveries'].get(k,0) or 0),2) for k in set(b['deliveries'])|set(a['deliveries'])}
  annual.append({'end':b['label'],'population':b['summary']['pop'],'foodStock':b['summary']['food'],'stockDelta':round(b['summary']['food']-a['summary']['food'],2),
   'deliveredFood':delta.get('food',0),'deliveredRawGrain':delta.get('rawGrain',0),'deliveredTools':delta.get('tools',0),'deliveredFirewood':delta.get('firewood',0)})
 actions=[r for r in x['actions'] if r['result']['ok']]
 builds=[{'elapsed':round(a['at']-x['prefixTime'],2),'building':a['action']['building'],'coordinates':[a['action']['x'],a['action']['z'],a['action']['rot']],'reason':a['reason']} for a in actions if a['action']['type']=='build']
 finalfood={k:round(v,3) for k,v in final['resources']['foodTypes'].items()}
 receipt={'seed':seed,'mode':mode,'status':status,'originalStatus':x['status'],'nativeLedgerCompleteByID':complete,'nativeEventIDs':{'startMax':start_max,'endMax':end_max,'observedUnique':len(entries)},'events':unique_counts,
  'first30':x['first30'],'completed30Winters':x['completed30Winters'],'milestone':x['milestone'],'popLossObserved':x['popLossObserved'],'minFood':x['minFood'],'minHealth':x['minHealth'],'maxStorage':x['maxStorage'],
  'winterUnderTargetSamples5s':x['winterLowCover'],'winterZeroFuelSamples5s':x['winterEmptySamples'],'foodZeroSamples5s':x['foodEmptySamples'],
  'final':x['final'],'finalFoodTypes':finalfood,'sampledLaborPercent':labor,'annual':annual,'builds':builds,'successfulActions':x['successful'],'executeRejected':x['rejected'],
  'construction':x['construction'],'declaredBuildCosts':x['actionCosts'],'advanceTicks':x['advanceTicks'],'wallSecondsIncludingReplay':x['wallSeconds'],'branchReplay':x['replay'],
  'scope':'Events deduplicated by native monotonically increasing ID from branch-start, annual and final real GameAPI snapshots. The original controller used rounded observation and raw timestamps, causing duplicate counts; this replaces interpretation only, no policy/run changes. No event records missing if nativeLedgerCompleteByID true; durations still sampled, not continuous. Costs are declared commitments, not total actual material consumption. Labor is sampled state share, not dedicated haul-only.'}
 result.append(receipt)
(base/'study-verified-summary.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
for x in result:
 f=x['final']; print(x['seed'],x['mode'],x['status'],f['pop'],'first30',x['first30'],'winters',x['completed30Winters'],'F',f['food'],'min',x['minFood'],'H',x['minHealth'],'tools',f['tools'],'idle%',x['sampledLaborPercent']['idle'],'cost',x['declaredBuildCosts'],'events',x['events'],'ledgerComplete',x['nativeLedgerCompleteByID'])
