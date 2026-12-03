const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { MemoryDatabase } = require('./helpers/memory-database.cjs');
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('wrangler')] }));
const dir = fs.mkdtempSync(path.join(__dirname, '../.label-tests-'));
let route;
before(async () => {
  await build({ entryPoints: [path.join(__dirname, '../worker/chassis-labels.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(dir, 'route.cjs') });
  route = require(path.join(dir, 'route.cjs')).chassisLabelsRoute;
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const url = (id = 'consumo:teste') => 'https://portal.test/api/chassis-labels?id=' + encodeURIComponent(id);
const values = { partNumber: '19000001-00', model: 'BC22S02', lot: '1363', expectedUpdatedAt: '' };
const post = (body, id, origin = 'https://portal.test') => new Request(url(id), { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('consulta lê configuração; somente ADM grava; BOMs permanecem independentes', async () => {
  const db = new MemoryDatabase();
  try {
    const initial = await (await route(new Request(url()), db, 'viewer')).json();
    assert.equal(initial.canEdit, false); assert.equal(initial.setting, null);
    assert.equal((await route(post(values), db, 'viewer')).status, 403);
    assert.equal((await route(post(values), db, 'analyst')).status, 403);
    assert.equal((await route(post(values, undefined, 'https://outside.test'), db, 'admin')).status, 403);
    const saved = await (await route(post(values), db, 'admin')).json();
    assert.equal(saved.setting.partNumber, values.partNumber);
    const read = await (await route(new Request(url()), db, 'viewer')).json();
    assert.deepEqual(read.setting, saved.setting);
    assert.equal((await (await route(new Request(url('consumo:outra')), db, 'viewer')).json()).setting, null);
    assert.equal((await route(post({ ...values, partNumber: '19000002-00' }), db, 'admin')).status, 409);
    assert.equal((await route(post({ ...values, partNumber: '19000002-00', expectedUpdatedAt: saved.setting.updatedAt }), db, 'admin')).status, 200);
  } finally { db.close(); }
});
test('PN inválido, chave inválida e envio muito grande sem Content-Length são rejeitados', async () => {
  const db = new MemoryDatabase();
  try {
    assert.equal((await route(post({ ...values, partNumber: 'componente' }), db, 'admin')).status, 400);
    assert.equal((await route(new Request(url('7000')), db, 'viewer')).status, 400);
    assert.equal((await route(post({ ...values, padding: 'x'.repeat(3000) }), db, 'admin')).status, 413);
    assert.equal((await (await route(new Request(url()), db, 'viewer')).json()).setting, null);
  } finally { db.close(); }
});
