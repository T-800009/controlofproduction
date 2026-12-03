const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MemoryDatabase } = require('./helpers/memory-database.cjs');
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('wrangler')] }));

test('o RA autorizado cria um rascunho comum e uma única associação mesmo após reenvio', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('External requests are disabled'); });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'scrap-qa-local-'));
  const db = new MemoryDatabase();
  t.after(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); });
  await build({ entryPoints: [path.join(__dirname, '../worker/index.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: path.join(temp, 'worker.cjs') });
  const worker = require(path.join(temp, 'worker.cjs')).default;
  const origin = 'https://portal.test';
  const route = '/api/integracoes/qa/scrap-form';
  const env = { DB: db, PORTAL_PASSWORD: 'synthetic-admin-password', REQUIRE_PASSWORD: 'false', ASSETS: { fetch: async () => new Response('local') } };
  const call = (url, options) => worker.fetch(new Request(origin + url, options), env);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const avaria = { id: 13, ra: 'RA-0084-2026', data: '2026-11-24', material: 'TESTE-00', descricao: 'Peça de teste', quantidade: 2, classe: 'B', defeito: 'Amassado', projeto: 'PROJETO TESTE', situacao: 'scrap' };
  function enviar(data, { stamp = String(Date.now()), assinado = data } = {}) {
    const signature = sign(null, Buffer.from(stamp + '\n' + JSON.stringify(assinado)), privateKey).toString('hex');
    return call(route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QA-Timestamp': stamp, 'X-QA-Signature': signature }, body: JSON.stringify(data) });
  }
  assert.equal((await enviar(avaria)).status, 403, 'O Worker usa a chave pública publicada quando não há configuração local.');
  env.BYD_QA_SCRAP_DRAFT_PUBLIC_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex');
  assert.equal((await enviar({ ...avaria, quantidade: 3 }, { assinado: avaria })).status, 403);
  assert.equal((await enviar(avaria, { stamp: String(Date.now() - 360_000) })).status, 403);
  assert.equal((await enviar({ ...avaria, classe: 'C' })).status, 400);
  assert.equal((await enviar({ ...avaria, situacao: 'analise' })).status, 400);

  const responses = await Promise.all([enviar(avaria), enviar(avaria)]);
  for (const response of responses) assert.equal(response.status, 200, await response.clone().text());
  const [first, second] = await Promise.all(responses.map(response => response.json()));
  assert.deepEqual(first, second);
  assert.match(first.number, /^SCRAP-\d{4}-0001$/);
  const { forms } = await (await call('/api/scrap-forms')).json();
  assert.equal(forms.length, 1);
  const [form] = forms;
  assert.equal(form.id, first.id);
  assert.equal(form.createdBy, 'BYD QA');
  assert.equal(form.status, 'draft');
  assert.deepEqual(form.signatures, []);
  assert.deepEqual(form.files, []);
  assert.equal(form.sentAt, null);
  assert.match(form.data.notes, /RA-0084-2026.*PROJETO TESTE/);
  assert.deepEqual(form.data.items[0], { date: '2026-11-24', material: 'TESTE-00', quantity: 2, name: 'Peça de teste', defect: 'Amassado', cause: '', vin: '', op: '', unitPrice: null, classification: 'B' });

  const login = await call('/auth/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password: env.PORTAL_PASSWORD }) });
  const headers = { Origin: origin, 'Content-Type': 'application/json', Cookie: login.headers.get('Set-Cookie').split(';')[0] };
  const postForm = (body) => call('/api/scrap-forms', { method: 'POST', headers, body: JSON.stringify(body) });
  const manualResponse = await postForm({ action: 'create', data: form.data });
  assert.equal(manualResponse.status, 200);
  assert.match((await manualResponse.json()).form.number, /^SCRAP-\d{4}-0002$/);
  assert.equal((await postForm({ action: 'delete', id: form.id, revision: form.revision })).status, 200);
  assert.deepEqual(await (await enviar(avaria)).json(), first);
  assert.equal((await (await call('/api/scrap-forms')).json()).forms.length, 1);
});
