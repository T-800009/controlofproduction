const { test } = require('node:test');
const assert = require('node:assert/strict');
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('wrangler')] }));
const { MemoryDatabase } = require('./helpers/memory-database.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('Posto a Posto usa o ADM, guarda versões separadas e protege a BOM original', async (t) => {
 const file = path.resolve(__dirname, '../worker/index.ts');
 const folder = fs.mkdtempSync(path.join(os.tmpdir(),'posto-api-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const outfile=path.join(folder,'worker.cjs');
 await build({entryPoints:[file],bundle:true,platform:'node',format:'cjs',outfile});
 const worker = require(outfile).default;
 const db = new MemoryDatabase();
 try {
  const origin='https://portal.test',password='senha-ficticia-do-teste';
  const env={DB:db,ASSETS:{fetch:async()=>new Response('asset')},PORTAL_PASSWORD:password,REQUIRE_PASSWORD:'false'};
  const req=(url, data, headers={})=>worker.fetch(new Request(origin+url,{method:data===undefined?'GET':'POST',headers:{Origin:origin,'CF-Connecting-IP':'posto-test',...headers,...(data===undefined?{}:{'Content-Type':data instanceof URLSearchParams?'application/x-www-form-urlencoded':'application/json'})},body:data===undefined?undefined:data instanceof URLSearchParams?data:JSON.stringify(data)}),env);
  const id='consumo:posto-bc12',route='/api/posto-a-posto?id='+encodeURIComponent(id);
  const bom={id,name:'BC12LE',revision:'BOM 1447',source:'Sintético',ops:['19000000001'],rows:[{id:'1',material:'00001234-00',unit:'PCS',required:1,consumption:{'19000000001':0}}]};
  const login=await req('/auth/login',new URLSearchParams({password}));
  assert.equal(login.status,303);
  const cookie=login.headers.get('set-cookie').split(';')[0],admin={Cookie:cookie};
  assert.equal((await req('/api/data',bom,admin)).status,200);
  const original=await (await req('/api/data?id='+encodeURIComponent(id))).json();
  const body={name:bom.name,revision:bom.revision,version:'new',fileName:'BC12_1447_Posto.xlsx',sheet:'Master List',rows:[{material:'00001234-00',posto:'P2',rack:'R1',location:'01.A'}]};
  assert.equal((await req(route,body)).status,403);
  assert.equal((await req(route,body,{...admin,Origin:'https://outside.test'})).status,403);
  assert.equal((await req(route,{...body,fileName:'BC12_1588_Posto.xlsx'},admin)).status,400);
  const response=await req(route,body,admin);
  assert.equal(response.status,200);
  const stored=await response.json(), viewer=await (await req(route)).json();
  assert.equal(viewer.canImport,false);
  assert.deepEqual(viewer.layout.rows,body.rows);
  assert.equal(viewer.version,stored.version);
  assert.equal((await req(route,body,admin)).status,409);
  assert.deepEqual(await (await req('/api/data?id='+encodeURIComponent(id))).json(),original);
  assert.equal((await req('/api/data-meta',{id,version:original.version,name:bom.name,revision:'BOM 1588'},admin)).status,200);
  assert.equal((await (await req(route)).json()).layout,null);
  assert.equal((await req(route,{...body,version:stored.version},admin)).status,409);
 } finally { db.close(); }
});
