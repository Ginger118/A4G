// Build the complete graph once. Selection and projection never change its membership.
class LayerNetwork {
  constructor(source, dictionary, model, space) {
    this.source = source;
    this.nodes = [];
    this.edges = [];
    this.byId = new Map();
    this.owners = new Map();
    const methods = {
      identity: ['本体信息','equipment_basic_information.OntologyEquipmentBasicInformationService.GetBasicElement'],
      state: ['设备状态','equipment_state.EquipmentStateService.QueryElementState'],
      system: ['系统状态','get_data_on_demand.GetDataOnDemandService.QueryStateOnDemand'],
      dynamic: ['动态模型参数','equipment_dynamic_parameter.OntologyEquipmentDynamicParameterService.QueryDeviceDynamicEquation'],
      static: ['静态参数','equipment_static_parameter.OntologyEquipmentStaticParameterService.GetElementParam'],
      trading: ['交易策略','get_data_on_demand.GetDataOnDemandService.QueryTradingOnDemand'],
    };
    const normalize = value => value.replaceAll('_', '').toLowerCase();
    const put = (id, label, layer, kind, extra = {}) => {
      const n = {id, label, layer, kind, ...extra};
      this.nodes.push(n);
      this.byId.set(id, n);
    };
    const link = (a, b) => this.edges.push([a, b]);
    for (const [stationId, entities] of source.byStation) {
      const site = source.stations.find(s => s.id === stationId);
      for (const e of entities) {
        if (!this.owners.has(e.key)) this.owners.set(e.key, []);
        this.owners.get(e.key).push(site);
      }
    }
    const typeNames = {threevsc:'三端 VSC 换流器', threelcc:'三端 LCC 换流器', buscircuitbreaker:'母线断路器', transmissionline:'输电线路', synccondenser:'调相机', svc:'静止无功补偿器', svg:'静止无功发生器', sssc:'静止同步串联补偿器', tcsc:'可控串联补偿器', upfc:'统一潮流控制器', section:'输电断面'};
    for (const [key,schema] of Object.entries(model.relationSchemas)) {
      if (key === 'scene') continue;
      const family = normalize(key);
      const registered = space.devices.find(d => normalize(d.device_type) === family);
      const sheet = source.tables.find(t => normalize(t.family) === family);
      const name = registered?.name || typeNames[family] || sheet?.label || key;
      const fields = Object.entries(dictionary.fields).filter(([k]) => normalize(k) === family).flatMap(([,rows]) => rows);
      const exports = source.entities.filter(e => normalize(e.family) === family);
      const archive = (model.component_entities || []).filter(e => normalize(e.device_type) === family);
      put('type/'+family,name+' · 类型定义',3,'type',{family, name, schema, fields, archive, exports,
        registered:space.fields.filter(f => normalize(f.device_type) === family), scope:'类型目录'});
    }
    this.name = e => {
      if (e.name && e.name !== '未命名' && !/^[a-f0-9]{32}$/i.test(e.name)) return e.name;
      const ends = [e.props.station1Id,e.props.station2Id].map(k => source.stations.find(s => s.id === k)?.name);
      if (ends.every(Boolean)) return ends.join('–')+' 线组';
      return source.tables[e.ti].label+' #'+(e.ri+1);
    };
    for (const e of source.entities) {
      const site = source.stations.includes(e);
      const owners = this.owners.get(e.key) || [];
      const extra = {e, family:e.family, scope:site?e.key:owners[0]?.key || '全网'};
      const stationKinds={'fire-plant':'火电厂','photovoltaic-plant':'光伏电站','wind-plant':'风电场','clean-energy':'清洁能源电站'};
      const kind=stationKinds[e.props.stationType] || source.tables[e.ti].label.replace(/表$/,'');
      put(e.key,kind+' · '+this.name(e),3,site?'station':'device',extra);
      const type = 'type/'+normalize(e.family);
      if (this.byId.has(type)) link(type,e.key);
      for (const owner of owners) link(owner.key,e.key);
      if (site) {
        const dyn = 'dynamic/'+e.key;
        put(dyn,this.name(e)+' · 联合观测',1,'dynamic',extra);
        link(e.key,dyn);link(dyn,'state-api');
        for (const child of source.byStation.get(e.id).filter(d => d.props.stationId === e.id)) link(child.key,dyn);
      }
      for (const ref of source.refs(e,['dynamic'])) {
        const mod = 'module/'+ref.ti+'/'+ref.ri;
        put(mod,this.name(e)+' / '+source.tables[ref.ti].label,2,'module',{...extra,ref});
        link(mod,e.key);link(mod,'dynamic-api');
        for (const owner of owners) link(mod,'dynamic/'+owner.key);
      }
      const fields = 'field/'+e.key;
      put(fields,this.name(e)+' · 字段',5,'fields',extra);
      for (const role of Object.keys(methods)) {
        const api = role+'-api';
        if (source.refs(e,[role]).length) {link(e.key,api);link(api,fields)}
      }
      const measured=source.refs(e,['state','system']);
      if (measured.length) {
        const metric = 'metric/'+e.key;
        put(metric,this.name(e)+' · 实体指标',5,'entity',extra);
        for(const role of new Set(measured.map(r=>source.tables[r.ti].source)))link(role+'-api',metric);
        link(metric,'time');link(metric,'space');
      }
    }
    // L1 is one traceable workbook row (or one entity series), never one dot per column.
    for (const [ti,table] of source.tables.entries()) {
      for (const [ri,row] of table.records.entries()) {
        const e = source.lookup.get(table.family+'/'+row.id);
        const id = 'record/'+ti+'/'+ri;
        const category = {identity:'本体',static:'静态',dynamic:table.label,state:'状态',system:'系统状态',trading:'交易'}[table.source];
        put(id,(e ? this.name(e) : row.name)+' · '+category,1,'record',{e,ref:{ti,ri},family:table.family,scope:e?.key});
        if(methods[table.source])link(id,table.source+'-api');
        if (table.source==='dynamic') link(id,'module/'+ti+'/'+ri);
        else if (e) link(id,e.key);
      }
    }
    for (const [role,[label,method]] of Object.entries(methods)) {
      put(role+'-api',label+'查询',4,role+'-api',{role,method});
    }
    put('time','时间聚合',6,'time');put('space','空间聚合',6,'space');put('both','时空聚合',7,'both');
    link('time','both');link('space','both');
  }

  // Place real records on the overview; the complete index still drives lookup,
  // field reads and navigation. An edge always retains its original endpoints.
  overview(preferredDevice) {
    const representatives = new Map();
    const stationId = preferredDevice?.props.stationId;
    for (const node of this.nodes) {
      let group = node.id;
      if (['type','fields','dynamic'].includes(node.kind)) continue;
      if (node.kind === 'record') group = 'record-table/'+node.ref.ti;
      if (node.kind === 'station') group = 'station-type/'+node.family;
      if (node.kind === 'entity' && node.e !== preferredDevice) continue;
      if (node.kind === 'device' || node.kind === 'dynamic') group = node.kind + '/' + node.family;
      if (node.kind === 'module') group = 'module-table/' + node.ref.ti;
      const previous = representatives.get(group);
      if (!previous || node.e === preferredDevice ||
          (node.kind === 'dynamic' && node.e.id === stationId) ||
          (previous.e?.unmatched && node.e && !node.e.unmatched)) {
        representatives.set(group, node);
      }
    }
    const nodes = [...representatives.values()];
    const ids = new Set(nodes.map(node => node.id));
    return {nodes, ids, edges:this.edges.filter(([from,to]) => ids.has(from) && ids.has(to))};
  }

  // Fold along the actual owner and entity keys. Multi-terminal elements keep both
  // ends on L0; a row without a master does not acquire a neighbouring station.
  branch(device, station) {
    const e = device || station;
    if (!e) return {nodes:[],ids:new Set(),edges:[]};
    const ids = new Set([e.key]);
    const owners = this.owners.get(e.key) || [];
    const owner = owners.includes(station) ? station : owners[0];
    if (owner) ids.add(owner.key);
    for (const {ti,ri} of this.source.refs(e,['identity','static','dynamic','state','trading','system'])) {
      ids.add('record/'+ti+'/'+ri);
      const role=this.source.tables[ti].source;
      if (role==='dynamic') ids.add('module/'+ti+'/'+ri);
      ids.add(role+'-api');
      ids.add('field/'+e.key);
      if (role==='state'||role==='system') {
        for (const id of ['metric/'+e.key,'time','space','both']) ids.add(id);
      }
    }
    const nodes=Array.from(ids,id=>this.byId.get(id)).filter(Boolean);
    const edges=this.edges.filter(([from,to])=>ids.has(from)&&ids.has(to));
    return {nodes,ids,edges};
  }
}
