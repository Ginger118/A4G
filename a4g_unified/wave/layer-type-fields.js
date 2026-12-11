// Join definitions within one family and table role. Keep SQL column paths
// intact and use the complete JSON member path when matching Go fields.
function layerTypeFields(n) {
  const labels = {identity:'身份与归属', static:'静态参数', dynamic:'动态模型配置', state:'运行状态', trading:'交易决策', indicator:'评估指标'};
  const roles = {Ontology:'identity', Para:'static', Dynamic:'dynamic', State:'state', Trading:'trading', Indicator:'indicator'};
  const groups = new Map(Object.keys(labels).map(role => [role, new Map()]));
  const tables = new Map(Object.entries(n.schema || {}).map(([role, def]) => [def.table, role]));
  const matches = new Map();

  function field(role, path) {
    if (!groups.has(role)) groups.set(role, new Map());
    const rows = groups.get(role);
    if (!rows.has(path)) rows.set(path, {label:path, value:'', sources:new Set()});
    return rows.get(path);
  }
  function memberKey(table, member) {
    return table + '.' + member.replaceAll('_', '').toLowerCase();
  }
  function column(table, member) {
    const path = table + '.' + member;
    const row = field(tables.get(table) || table, path);
    const key = memberKey(table, member);
    // If two distinct SQL paths normalize alike, retain both and list the Go
    // definition separately instead of guessing which column it belongs to.
    if (!matches.has(key)) matches.set(key, row);
    else if (matches.get(key) !== row) matches.set(key, null);
    return row;
  }

  for (const [,path,description,file,pointer] of n.fields || []) {
    const dot = path.indexOf('.');
    const row = dot < 0 ? field('字段定义', path) : column(path.slice(0, dot), path.slice(dot + 1));
    row.value ||= description;
    row.sources.add([file, pointer].filter(Boolean).join('#'));
  }
  for (const {table,fields} of Object.values(n.schema || {})) {
    for (const member of fields || []) {
      const row = column(table, member);
      if (!row.sources.size) row.sources.add('建模目录 · ' + table);
    }
  }
  for (const f of n.registered || []) {
    const role = roles[f.category] || f.category;
    const table = n.schema?.[role]?.table;
    const row = (table && matches.get(memberKey(table, f.json_path))) || field(role, f.key || f.json_path);
    row.value ||= f.label;
    row.sources.add([f.key, f.source].filter(Boolean).join(' · '));
  }

  return [...groups].filter(([, rows]) => rows.size).map(([role, rows]) => ({
    label:labels[role] || role,
    rows:[...rows.values()].map(row => ({label:row.label, value:row.value || '字段定义', note:[...row.sources].filter(Boolean).join(' / ')}))
  }));
}
