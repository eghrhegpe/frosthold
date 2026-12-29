import {boot,setup} from './sim.mjs';
for(const c of [{scene:'build'},{scene:'build',factor:'maturity',k:1.1},{scene:'build',option:'reserve'},{scene:'build',option:'reserve',factor:'maturity',k:1.1}]){
 const s=setup(boot(c),c),times=[];
 let frost=0,harvest=0;
 s.observe({sow(){times.push(+s.time.toFixed(2))},frost(n){frost+=n},drop(v,b,k){if(k==='rawGrain')harvest++},consume(){}});
 for(let i=0;i<7200;i++)s.stepWorld(.05);
 console.log(JSON.stringify({c,times,frost,harvest}));
}
