// Stable row-major cell keys. A region is a disposable index, never a crop owner.
export class Fields {
  constructor(width,height,people=4){
    this.width=width
    this.size=width*height
    this.people=people
    this.cells=new Map()
    this.regions=[]
    this.time=0
    this.grain=0
    this.tools=24
  }
  edit(keys,plant){
    let changed=false
    for(const k of keys){
      if(!Number.isInteger(k)||k<0||k>=this.size)continue
      if(!plant)changed=this.cells.delete(k)||changed
      else if(!this.cells.has(k)){
        this.cells.set(k,{idleSince:this.time,ready:null,task:null,improved:false})
        changed=true
      }
    }
    if(!changed)return
    const seen=new Set()
    const old=this.regions
    this.regions=[]
    const byKey=new Map()
    for(const k of this.cells.keys()){
      if(seen.has(k))continue
      const r={keys:[k],limit:0}
      seen.add(k)
      for(const i of r.keys){
        byKey.set(i,r)
        const x=i%this.width
        for(const j of [i-this.width,i+this.width,x?i-1:-1,x<this.width-1?i+1:-1]){
          if(!seen.has(j)&&this.cells.has(j)){seen.add(j);r.keys.push(j)}
        }
      }
      this.regions.push(r)
    }
    // Apportion old posts across surviving fragments, preferring work in progress.
    for(const prev of old){
      let left=prev.limit
      for(const busy of [true,false])for(const i of prev.keys){
        if(left&&byKey.has(i)&&!!this.cells.get(i).task===busy){
          byKey.get(i).limit++
          left--
        }
      }
    }
  }
  get assigned(){return this.regions.reduce((n,r)=>n+r.limit,0)}
  staff(r,delta){
    if(!this.regions.includes(r)||!Number.isInteger(delta))return
    r.limit=Math.max(0,Math.min(r.keys.length,r.limit+Math.min(delta,this.people-this.assigned)))
  }
  cost(r){return r.keys.filter(i=>!this.cells.get(i).improved).length*2}
  upgrade(r){
    if(!this.regions.includes(r)||this.cost(r)>this.tools)return false
    this.tools-=this.cost(r)
    for(const i of r.keys)this.cells.get(i).improved=true
    return true
  }
  harvest(key){this.grain+=6}
  tick(){
    this.time++
    this.work(this.people)
  }
  work(available){
    for(const r of this.regions){
      let slots=Math.min(r.limit,available)
      // Resume suspended work, then harvest oldest ripe crops, then sow.
      const queue=[]
      for(const i of r.keys){
        const c=this.cells.get(i)
        if(c.task||c.ready===null||c.ready<=this.time)queue.push(i)
      }
      queue.sort((i,j)=>{
        const a=this.cells.get(i),b=this.cells.get(j)
        return Number(!!b.task)-Number(!!a.task)||(a.ready??Infinity)-(b.ready??Infinity)||a.idleSince-b.idleSince
      })
      for(const i of queue){
        const c=this.cells.get(i)
        if(slots<=0)break
        slots--
        available--
        c.task??={remaining:c.improved?2:4,total:c.improved?2:4}
        if(--c.task.remaining)continue
        c.task=null
        if(c.ready===null)c.ready=this.time+12
        else{this.harvest(i);c.ready=null;c.idleSince=this.time}
      }
    }
    return available
  }
}

// One trip reserves a single six-unit lot. Both endpoints are fixed at dispatch.
export class Harvest extends Fields {
  constructor(width,height,people=4){
    super(width,height,people)
    this.depot=this.size-1
    this.pending=[]
    this.trips=[]
    this.stored=0
    this.auto=true
    this.farming=0
  }
  moveDepot(key){
    if(!Number.isInteger(key)||key<0||key>=this.size||this.cells.has(key))return false
    this.depot=key
    return true
  }
  edit(keys,plant){
    super.edit([...keys].filter(i=>i!==this.depot),plant)
  }
  harvest(key){
    super.harvest(key)
    this.pending.push({key,since:this.time})
  }
  distance(key){
    const w=this.width
    return Math.abs(key%w-this.depot%w)+Math.abs(Math.floor(key/w)-Math.floor(this.depot/w))
  }
  dispatch(){
    const lot=this.pending.shift()
    const distance=this.distance(lot.key)
    this.trips.push({...lot,depot:this.depot,distance,start:this.time,end:this.time+2*distance+2})
  }
  tick(){
    this.time++
    this.trips=this.trips.filter(t=>{
      if(t.end>this.time)return true
      this.stored+=6
      return false
    })
    let free=this.people-this.trips.length
    // Escalate only after sustained backlog. Keep one farmer for ongoing work.
    const age=this.pending.length?this.time-this.pending[0].since:0
    const reserve=this.auto&&age>=12&&this.pending.length>=3
      ? Math.min(2,Math.max(1,this.people-1)) : Number(age>=6)
    while(free&&this.pending.length&&this.trips.length<reserve){
      this.dispatch()
      free--
    }
    // Rotate which region lends a worker when returning carriers delay staffing.
    if(free<this.assigned&&this.regions.length>1)this.regions.push(this.regions.shift())
    const idle=this.work(free)
    this.farming=free-idle
    const capacity=this.auto?idle:Math.min(idle,Math.max(0,1-this.trips.length))
    for(let i=0;i<capacity&&this.pending.length;i++)this.dispatch()
  }
}
