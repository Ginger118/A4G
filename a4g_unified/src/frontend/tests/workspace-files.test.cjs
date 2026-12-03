const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/components/workspace-files.ts'), 'utf8');
const moduleCode = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;

function transport() {
  // Requests are announced when send() starts, including after asynchronous file reads.
  const sent = [];
  const waiting = [];
  class Xhr {
    upload = {};
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader() {}
    send(body) {
      this.body = body;
      if (waiting.length) waiting.shift()(this);
      else sent.push(this);
    }
    finish(status, body) { this.status = status; this.response = body; this.onload(); }
    abort() { this.onabort(); }
  }
  const context = {exports:{}, XMLHttpRequest:Xhr, DOMException};
  vm.runInNewContext(moduleCode,context);
  return {
    upload:context.exports.uploadWorkspaceFile,
    nextRequest:() => sent.length ? Promise.resolve(sent.shift()) : new Promise(resolve => waiting.push(resolve)),
  };
}
const binary = () => new File([new Uint8Array([0,1,255])], '原始.7z');

test('transfer progress comes from bytes, and 100% waits for the server', async () => {
  const {upload,nextRequest} = transport();
  const events = [];
  const file = binary();
  let saved = false;
  const result = upload(file,p => events.push(p)).then(x => { saved = true; return x; });
  const request = await nextRequest();
  assert.equal(request.url, '/api/assets/attachments?name='+encodeURIComponent(file.name));
  assert.equal(request.body,file);
  request.upload.onprogress({lengthComputable:false,loaded:1,total:0});
  assert.equal(events.at(-1).percent,null);
  request.upload.onprogress({lengthComputable:true,loaded:6,total:8});
  assert.equal(events.at(-1).percent,75);
  request.upload.onload();
  assert.equal(events.at(-1).phase,'confirming');
  assert.equal(events.at(-1).percent,100);
  await Promise.resolve();
  assert.equal(saved,false);
  request.finish(201,{id:'asset-1',kind:'attachment',name:file.name,metadata:{}});
  assert.equal((await result).asset.id,'asset-1');
});

test('CSV validation failure preserves exactly the original file', async () => {
  const {upload,nextRequest} = transport();
  const file = new File(['x,y\n3,6'], 'data.csv');
  const result = upload(file);
  const parse = await nextRequest();
  assert.equal(JSON.parse(parse.body).kind,'dataset');
  parse.finish(422,{detail:'列名不符合示例'});
  const archive = await nextRequest();
  assert.equal(archive.body,file);
  archive.finish(201,{id:'asset-2',kind:'attachment'});
  assert.match((await result).notice,/列名/);
});

test('Markdown enters the existing knowledge index', async () => {
  const {upload,nextRequest} = transport();
  const result = upload(new File(['可检索文档'],'阅读.MD'));
  const req = await nextRequest();
  assert.equal(req.url,'/api/assets');
  assert.equal(JSON.parse(req.body).kind,'knowledge');
  req.finish(201,{id:'doc-1',kind:'knowledge'});
  assert.equal((await result).asset.id,'doc-1');
});

test('network failure can be retried, and cancellation rejects the request', async () => {
  const {upload,nextRequest} = transport();
  const file = binary();
  const failed = upload(file);
  (await nextRequest()).onerror();
  await assert.rejects(failed,/重试/);
  const retried = upload(file);
  (await nextRequest()).finish(201,{id:'asset-3',kind:'attachment'});
  assert.equal((await retried).asset.id,'asset-3');
  const controller = new AbortController();
  const cancelled = upload(file,undefined,controller.signal);
  await nextRequest();
  controller.abort();
  await assert.rejects(cancelled, error => error.name === 'AbortError');
});

test('the size limit is enforced and a CSV on the knowledge page stays an original', async () => {
  const {upload,nextRequest} = transport();
  await assert.rejects(upload({name:'large.bin',size:10_000_001}), /10 MB/);
  const csv = new File(['x,y'], 'data.csv');
  const result = upload(csv,undefined,undefined,{knowledgeOnly:true});
  const req = await nextRequest();
  assert.equal(req.body,csv);
  req.finish(201,{id:'asset-4',kind:'attachment'});
  assert.equal((await result).asset.kind,'attachment');
});
