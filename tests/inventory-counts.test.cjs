// Contagens do Inventário salvas no banco: quem grava num aparelho vê no outro.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
let inventoryCountsRoute;
test.before(async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'inv-counts-'));
  await build({entryPoints:[path.join(__dirname,'../worker/inventory-counts.ts')],bundle:true,platform:'node',format:'cjs',outfile:temp+'/inventory-counts.cjs',logLevel:'error'});
  ({inventoryCountsRoute}=require(temp+'/inventory-counts.cjs'));
});
const fakeD1=()=>new MemoryDatabase();
const origin = "https://site.test";
const get = (q = "") => new Request(origin + "/api/inventory-counts" + q);
const send = (body, method = "POST") => new Request(origin + "/api/inventory-counts", { method, headers: { "content-type": "application/json", origin, "sec-fetch-site": "same-origin" }, body: body === undefined ? undefined : JSON.stringify(body) });

test("contagem gravada no celular aparece no PC; consulta só lê; ADM limpa tudo", async () => {
  const db = fakeD1();
  let r = await (await inventoryCountsRoute(get(), db, "viewer")).json();
  assert.deepEqual(r.counts, {}); assert.equal(r.canEdit, false);
  assert.equal((await inventoryCountsRoute(send({ key: "7000|20000001-00", counted: 5 }), db, "viewer")).status, 403);

  r = await (await inventoryCountsRoute(send({ key: "7000|20000001-00", counted: 5 }), db, "analyst")).json();
  assert.equal(r.counts["7000|20000001-00"].counted, 5);
  assert.equal(r.counts["7000|20000001-00"].by, "Analista");

  const other = await (await inventoryCountsRoute(get(), db, "viewer")).json();
  assert.equal(other.counts["7000|20000001-00"].counted, 5, "outro aparelho vê a mesma contagem");
  const same = await (await inventoryCountsRoute(get("?revision=" + encodeURIComponent(other.revision)), db, "viewer")).json();
  assert.equal(same.unchanged, true);

  assert.equal((await inventoryCountsRoute(send({ key: "9999|x", counted: 1 }), db, "admin")).status, 400);
  assert.equal((await inventoryCountsRoute(send({ key: "7001|20000002-00", counted: -1 }), db, "admin")).status, 400);
  await inventoryCountsRoute(send({ key: "7001|20000002-00", counted: 2.5 }), db, "admin");
  r = await (await inventoryCountsRoute(send({ key: "7000|20000001-00", counted: null }), db, "admin")).json();
  assert.deepEqual(Object.keys(r.counts), ["7001|20000002-00"]);

  assert.equal((await inventoryCountsRoute(send(undefined, "DELETE"), db, "analyst")).status, 403);
  r = await (await inventoryCountsRoute(send(undefined, "DELETE"), db, "admin")).json();
  assert.deepEqual(r.counts, {});
});
