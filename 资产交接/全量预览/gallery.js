'use strict';
const groups = document.querySelector('#groups');
const search = document.querySelector('#search');
const content = document.querySelector('#content');
const outline = document.querySelector('#outline');
const notice = document.querySelector('#notice');
const selected = new Set();
let filter = '';
let entries = [];

function add(parent, tag, text, className) {
  const child = document.createElement(tag);
  if (text) child.textContent = text;
  if (className) child.className = className;
  parent.append(child);
  return child;
}
function openLink(parent, title, url, className) {
  const link = add(parent, 'a', title, className);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
async function copy(value, success) {
  try {
    await navigator.clipboard.writeText(value);
    notice.textContent = success;
  } catch {
    notice.textContent = '复制未完成，可以选中文字手动复制。';
  }
}
function draft() {
  const chosen = entries.filter(item => selected.has(item.id));
  const references = chosen.map(item => '- ' + item.title + '｜' + item.path + '｜' + item.description);
  const data = chosen.filter(item => item.group === '数据与说明');
  const sources = data.map(item => '- ' + item.title + ' · ' + item.path);
  outline.value = [
    '1. 保留的内容\n填写需要保留的模块、交互与计算口径。\n' + references.join('\n'),
    '2. 基座与嵌入\n填写采用哪个版本作主界面，并说明参考哪些资产、嵌入哪部分。',
    '3. 数据入口与类型\n填写原件路径、数据类型及使用批次。\n' + sources.join('\n'),
    '4. 数据灌入位置\n填写目标页面、字段映射、实体主键和数据处理方式。',
    '5. 最终目标与验收\n填写主操作路径、可核查的原值、指标规则和交付形式。'
  ].join('\n\n');
}
function card(parent, item) {
  const article = add(parent, 'article');
  if (item.url) {
    const thumbnail = openLink(article, '', item.url, 'thumb');
    thumbnail.setAttribute('aria-label', '打开' + item.title);
    const image = add(thumbnail, 'img');
    image.alt = item.title + '打开后的实拍';
    image.loading = 'lazy';
    image.onerror = () => {
      image.remove();
      add(thumbnail, 'span', '点击查看页面');
    };
    image.src = '/previews/' + item.id + '.jpg';
  }
  const box = add(article, 'div', null, 'copy');
  add(box, 'small', item.data);
  add(box, 'h3', item.title);
  add(box, 'p', item.description);
  const path = add(box, 'code', item.path, 'file');
  path.title = item.path;
  const actions = add(box, 'div', null, 'actions');
  if (item.url) openLink(actions, '打开', item.url, 'button');
  add(actions, 'button', '复制路径').onclick = () => copy(item.path, '已复制文件路径');
  const label = add(actions, 'label');
  const checkbox = add(label, 'input');
  checkbox.type = 'checkbox';
  checkbox.checked = selected.has(item.id);
  checkbox.onchange = () => {
    if (checkbox.checked) selected.add(item.id);
    else selected.delete(item.id);
    draft();
    notice.textContent = '已选 ' + selected.size + ' 项';
  };
  label.append(' 纳入草稿');
}
function render() {
  const query = search.value.trim().toLowerCase();
  content.replaceChildren();
  const matches = entries.filter(item =>
    (!filter || item.group === filter) &&
    (!query || [item.title, item.description, item.data, item.path].some(text => text.toLowerCase().includes(query)))
  );
  for (const name of new Set(matches.map(item => item.group))) {
    const section = add(content, 'section');
    add(section, 'h2', name);
    const grid = add(section, 'div', null, 'grid');
    matches.filter(item => item.group === name).forEach(item => card(grid, item));
  }
  document.querySelector('#count').textContent = matches.length + ' 项';
  if (!matches.length) add(content, 'p', '没有匹配的资产');
}
search.oninput = render;
document.querySelector('#copy-outline').onclick = () => copy(outline.value, '已复制提示词草稿');
fetch('assets.json').then(response => {
  if (!response.ok) throw Error('资产目录读取失败');
  return response.json();
}).then(items => {
  entries = items;
  for (const group of ['', ...new Set(entries.map(item => item.group))]) {
    const button = add(groups, 'button', group || '全部');
    button.classList.toggle('selected', !group);
    button.onclick = () => {
      filter = group;
      for (const control of groups.children) {
        control.classList.toggle('selected', control === button);
        control.setAttribute('aria-pressed', String(control === button));
      }
      render();
    };
    button.setAttribute('aria-pressed', String(!group));
  }
  render();
  draft();
}).catch(error => { content.textContent = error.message; });
