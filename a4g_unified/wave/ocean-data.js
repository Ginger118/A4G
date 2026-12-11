'use strict';
// A table occurrence is identified by its sheet as well as its Domain table.
// Several dynamic-model worksheets share the same table name.
class OceanData {
  constructor(data){
    this.data=data;
    this.cache=new Map();
    this.tables=data.tables;
    this.periods=Math.max(1,...this.tables.map(t=>t.periods));
    this.index=new Map();
    this.identities=new Map();
    for(const [ti,table] of this.tables.entries()){
      for(const [ri,row] of table.records.entries()){
        const key=JSON.stringify([table.family,row.id]);
        if(!this.index.has(key))this.index.set(key,[]);
        this.index.get(key).push({ti,ri});
        if(table.source==='identity'){
          if(!this.identities.has(row.id))this.identities.set(row.id,[]);
          this.identities.get(row.id).push({ti,ri});
        }
      }
    }
  }
  fields(ti,ri){
    const t=this.tables[ti],r=t.records[ri];
    return !r?[]:t.periods?r.series.map(s=>s[0]):t.fields.map((_,i)=>i);
  }
  pick(ti,ri=0,member){
    const t=this.tables[ti],ids=this.fields(ti,ri);
    const fi=ids.find(i=>t.fields[i].key===member)??ids.find(i=>t.fields[i].key==='p')??
      ids.find(i=>!['element_id','model_id','name'].includes(t.fields[i].column)&&!t.fields[i].key.toLowerCase().endsWith('id'))??ids[0]??-1;
    return {ti,ri,fi};
  }
  field(table,member){
    const ti=this.tables.findIndex(t=>t.table===table&&t.fields.some(f=>f.key===member));
    return ti<0?null:this.pick(ti,0,member);
  }
  async series(ref){
    const {ti,ri,fi}=ref,t=this.tables[ti],r=t.records[ri];
    if(!r||fi<0)return null;
    if(!t.periods)return r.values[fi];
    const entry=r.series.find(x=>x[0]===fi);
    if(!entry)return null;
    const id=entry[2],packed=this.data.series[id];
    if(Object.hasOwn(packed,'constant'))return packed.constant;
    if(!this.cache.has(id)){
      const bytes=Uint8Array.from(atob(packed.gzip),c=>c.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      this.cache.set(id,new Response(stream).json().catch(err=>{this.cache.delete(id);throw err}));
    }
    return this.cache.get(id);
  }
  async at(ref,period){
    const src=await this.series(ref);
    return this.tables[ref.ti].periods&&Array.isArray(src)?src[period-1]:src;
  }
  relations(ref){
    const t=this.tables[ref.ti],r=t.records[ref.ri];if(!r)return [];
    const peers=this.index.get(JSON.stringify([t.family,r.id]))||[];
    const related=peers.filter(v=>v.ti!==ref.ti).map(v=>({...v,kind:'同一实体'}));
    const master=peers.find(v=>this.tables[v.ti].source==='identity');
    if(master){
      const base=this.tables[master.ti],values=base.records[master.ri].values;
      base.fields.forEach((field,i)=>{
        if(field.column!=='element_id'&&field.column?.endsWith('_id')){
          const target=this.identities.get(String(values[i]));
          if(target?.length===1)related.push({...target[0],kind:field.label});
        }
      });
    }
    return related;
  }
  async effects(fields,start,length,task){
    const rows=[];
    for(const field of fields){
      const t=this.tables[field.ti];
      if(!t.periods)continue;
      for(const [ri,record] of t.records.entries()){
        const ref={...field,ri},src=await this.series(ref);
        const sampled=Array.isArray(src)?src.slice(start-1,start-1+length):Array(length).fill(src);
        if(sampled.length!==length||!sampled.every(Number.isFinite))continue;
        const bid=task==='bids',member=t.fields[field.fi].key;
        rows.push({key:JSON.stringify([task,t.source,t.sheet,record.id,member,start,length]),
          ref,id:record.id,name:record.name,table:t.table,member,start,length,
          column:bid?'nonzero_count':'window_max',value:bid?sampled.filter(v=>v!==0).length:Math.max(...sampled)});
      }
    }
    return rows;
  }
}
