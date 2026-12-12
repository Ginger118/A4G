// Build the complete graph once. Selection and projection never change its membership.
class LayerNetwork {
  constructor(source, dictionary, model, space) {
    this.nodes = [];
    this.edges = [];
    this.byId = new Map();
    this.owners = new Map();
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
      put('type/'+family,name+' · 类型定义',2,'type',{family, name, schema, fields, archive, exports,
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
      put(e.key,kind+' · '+this.name(e),site?1:2,site?'station':'device',extra);
      const type = 'type/'+normalize(e.family);
      if (this.byId.has(type)) link(type,e.key);
      for (const owner of owners) link(owner.key,e.key);
      if (site) {
        const dyn = 'dynamic/'+e.key;
        put(dyn,this.name(e)+' · 联合动态',3,'dynamic',extra);
        link(e.key,dyn);link(dyn,'state-api');
        for (const child of source.byStation.get(e.id).filter(d => d.props.stationId === e.id)) link(child.key,dyn);
      }
      for (const ref of source.refs(e,['dynamic'])) {
        const mod = 'module/'+ref.ti+'/'+ref.ri;
        put(mod,this.name(e)+' / '+source.tables[ref.ti].label,3,'module',{...extra,ref});
        link(e.key,mod);link(mod,'static-api');
        for (const owner of owners) link(mod,'dynamic/'+owner.key);
      }
      const fields = 'field/'+e.key;
      put(fields,this.name(e)+' · 字段',5,'fields',extra);
      for (const [role,api] of [['identity','identity-api'],['static','static-api'],['state','state-api']]) {
        if (source.refs(e,[role]).length) {link(e.key,api);link(api,fields)}
      }
      if (source.refs(e,['state']).length) {
        const metric = 'metric/'+e.key;
        put(metric,this.name(e)+' · 实体指标',5,'entity',extra);
        link('state-api',metric);link(metric,'time');link(fields,'space');
      }
    }
    for (const [id,name] of [['static-api','静态参数查询'],['identity-api','实体定位'],['state-api','按需状态查询']]) put(id,name,4,id);
    put('time','时间原值统计',6,'time');put('space','空间原值统计',6,'space');put('both','时空原值统计',7,'both');
    link('time','both');link('space','both');
  }

  // Place real records on the overview; the complete index still drives lookup,
  // field reads and navigation. An edge always retains its original endpoints.
  overview(preferredDevice) {
    const representatives = new Map();
    const stationId = preferredDevice?.props.stationId;
    for (const node of this.nodes) {
      let group = node.id;
      if (node.kind === 'type' || node.kind === 'fields') continue;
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
}
