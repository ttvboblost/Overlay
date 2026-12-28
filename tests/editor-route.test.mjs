import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import route from '../backend/video_editor/route.js';

function call(handler, headers = {}) {
  const req = Object.assign(Readable.from(headers['Content-Length']==='0' ? [] : ['abc']), {
    query: {mode:'vertical'}, is: () => true,
    get: k => ({'Content-Length':'3','X-BLS-Consent':'audio-ai-v1', ...headers})[k]
  });
  const res = Object.assign(new EventEmitter(), {
    set() {}, sendStatus(code) {this.status = code}, json(data) {this.status=200;this.data=data}
  });
  return handler(req, res).then(() => res);
}
const session = () => ({sub:'test'});
const config = {OPENAI_API_KEY:'fake', BLS_EDITOR_MODEL:'mock'};
test('reject anonymous, missing consent, browser, excess bytes and disabled service', async () => {
  assert.equal((await call(route(()=>null))).status,401);
  const h = route(session,{});
  for (const [headers,status] of [[{'X-BLS-Consent':''},403],[{Origin:'test'},403],
    [{'Content-Length':'999999999'},413],[{},503]]) assert.equal((await call(h,headers)).status,status);
});
test('clean up successful and failed jobs, enforce per-user limit', async () => {
  let file;
  const h = route(session,config,async (_,args) => {
    file=args[2];
    assert.equal(fs.readFileSync(file,'utf8'),'abc');
    return {stdout:'{"clips":[]}'};
  });
  for(let i=0;i<4;i++) {
    assert.deepEqual((await call(h)).data,{clips:[]});
    assert.ok(!fs.existsSync(file));
  }
  assert.equal((await call(h)).status,429);
  const broken=route(session,config,async (_,args)=>{file=args[2];throw Error('failure')});
  assert.equal((await call(broken)).status,502);
  assert.ok(!fs.existsSync(file));
});

test('availability check does not upload or charge a job', async () => {
  const probe = {'Content-Length':'0','X-BLS-Check':'1'};
  let calls = 0;
  const h = route(session,config,async () => { calls++; return {stdout:'{"clips":[]}'} });
  assert.equal((await call(route(session,{}),probe)).status,503);
  assert.equal((await call(route(()=>null,config),probe)).status,401);
  assert.equal((await call(h,{'X-BLS-Check':'1'})).status,413);
  for(let i=0;i<6;i++) assert.equal((await call(h,probe)).status,204);
  assert.equal(calls,0);
  for(let i=0;i<4;i++) assert.equal((await call(h)).status,200);
  assert.equal((await call(h,probe)).status,429);
  assert.equal(calls,4);
});

test('use a server-only model default and isolate other environment values', async () => {
  let worker;
  const h = route(session, {OPENAI_API_KEY:'fake',UNRELATED:'private'}, async (_,args,opts) => {
    worker = opts.env;
    return {stdout:'{"clips":[]}'};
  });
  assert.equal((await call(h)).status,200);
  assert.equal(worker.BLS_EDITOR_MODEL,'gpt-4.1-mini');
  assert.equal(worker.UNRELATED, undefined);
});

