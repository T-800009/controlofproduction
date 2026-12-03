// Cota do Cloudflare D1 (plano grátis: 100 mil linhas gravadas por dia na conta):
// entrar como ADM sem gravar, erro de servidor em página (não JSON) e o custo em
// linhas gravadas de marcar, limpar e importar — medido no D1 local do Miniflare.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "..");
const req = createRequire(root + "/package.json");
const wr = req.resolve("wrangler");
const { Miniflare } = require(require.resolve("miniflare", { paths: [wr] }));
const { build } = require(require.resolve("esbuild", { paths: [wr] }));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cota-test-"));
let handler, storage, mf, db, old;
const ADMIN = crypto.randomBytes(16).toString("hex");
const ORIGIN = "https://portal.test";
const WRITE_LIMIT = "D1_ERROR: Your account has exceeded D1's free tier daily row write limit.";
const assets = { async fetch() { return new Response("<!doctype html><html><body>portal</body></html>", { headers: { "Content-Type": "text/html" } }); } };

before(async () => {
  await build({ entryPoints: [root + "/worker/index.ts"], bundle: true, platform: "node", format: "cjs", outfile: temp + "/worker.cjs", logLevel: "error" });
  await build({ entryPoints: [root + "/worker/storage.ts"], bundle: true, platform: "node", format: "cjs", outfile: temp + "/storage.cjs", logLevel: "error" });
  handler = require(temp + "/worker.cjs").default;
  storage = require(temp + "/storage.cjs");
  mf = new Miniflare({ modules: true, script: 'export default {fetch(){return new Response("x")}}', d1Databases: ["DB", "OLD"], compatibilityDate: "2026-05-15" });
  db = await mf.getD1Database("DB");
  old = await mf.getD1Database("OLD");
  await storage.ensureSchema(db);
});
after(async () => {
  await mf?.dispose();
  fs.rmSync(temp, { recursive: true, force: true });
});

const WRITE_SQL = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i;
const DATA_SQL = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE)\b/i;
/** O banco como fica com a cota de gravação esgotada: lê normalmente, recusa qualquer gravação.
 * warm: a estrutura já foi conferida nesta instância (CREATE passa), só os dados são recusados. */
function writesRefused({ warm = false, base = db } = {}) {
  const WRITE_SQL_ = warm ? DATA_SQL : WRITE_SQL;
  const refuse = () => Promise.reject(new Error(WRITE_LIMIT));
  const wrap = (sql, statement) => ({
    sql,
    raw: statement,
    bind: (...values) => wrap(sql, statement.bind(...values)),
    first: (...args) => (WRITE_SQL_.test(sql) ? refuse() : statement.first(...args)),
    all: () => (WRITE_SQL_.test(sql) ? refuse() : statement.all()),
    run: () => (WRITE_SQL_.test(sql) ? refuse() : statement.run()),
  });
  return { prepare: (sql) => wrap(sql, base.prepare(sql)), batch: (list) => (list.some((s) => WRITE_SQL_.test(s.sql)) ? refuse() : base.batch(list.map((s) => s.raw))) };
}
/** Soma as linhas gravadas (meta.rows_written do D1) de tudo o que passa por este banco. */
function metered() {
  const total = { written: 0 };
  const count = (result) => { total.written += Number(result?.meta?.rows_written || 0); return result; };
  const wrap = (statement) => ({
    raw: statement,
    bind: (...values) => wrap(statement.bind(...values)),
    all: async () => count(await statement.all()),
    run: async () => count(await statement.run()),
    first: async () => (count(await statement.all())).results[0] ?? null,
  });
  return { total, prepare: (sql) => wrap(db.prepare(sql)), batch: async (list) => { const results = await db.batch(list.map((s) => s.raw)); results.forEach(count); return results; } };
}
let ip = 1;
function client(extra = {}) {
  const env = { DB: db, ASSETS: assets, PORTAL_PASSWORD: ADMIN, ...extra };
  const call = (p, options = {}) => handler.fetch(new Request(ORIGIN + p, options), env);
  const login = (password, address = "203.0.113." + ip++) => call("/auth/login", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": address }, body: new URLSearchParams({ password }).toString() });
  const role = async (cookie) => (await (await call("/api/session", { headers: { Cookie: cookie } })).json()).role;
  return { env, call, login, role };
}
const sessionCookie = (response) => response.headers.get("Set-Cookie").split(";")[0];
const hmac = (secret, text) => crypto.createHmac("sha256", secret).update(text).digest("hex");
const epoch = async () => (await db.prepare("SELECT value FROM portal_settings WHERE key='session_epoch'").first())?.value || "0";

test("ADM entra mesmo com a cota de gravação esgotada: sessão assinada, consulta normal, gravação em JSON classificado", async () => {
  // Uma visita com o banco normal cria as tabelas e o segredo das sessões assinadas.
  assert.equal((await client().call("/api/session")).status, 200);
  assert.match(await epoch(), /^[a-f0-9]{64}$/, "segredo aleatório, guardado só no banco");
  const blocked = client({ DB: writesRefused() });
  const response = await blocked.login(ADMIN);
  assert.equal(response.status, 303, "entrar não depende de gravar no banco");
  const setCookie = response.headers.get("Set-Cookie");
  assert.match(setCookie, /__Host-portal_session=s\.[a-f0-9]{64}\.\d{13}\.[a-f0-9]{64}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800/);
  assert.match(setCookie, /wbyd_notice=write-quota; Path=\/; Secure; SameSite=Lax; Max-Age=\d+/, "a tela avisa que a gravação está pausada");
  assert.doesNotMatch(setCookie, new RegExp(await epoch()), "o segredo não vai para o navegador");
  const cookie = sessionCookie(response);
  assert.equal(await blocked.role(cookie), "admin");
  assert.equal(await client().role(cookie), "admin", "vale também depois que a cota volta");
  // Consulta continua; gravação falha com a mensagem certa, em JSON (a tela mostra o aviso único).
  assert.equal((await blocked.call("/api/data", { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await blocked.call("/entrar")).status, 200);
  const write = await blocked.call("/api/checks?id=consumo:bc22x-1268", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ id: "consumo:bc22x-1268", keys: ["19000002315|X|PCS"], checked: true }) });
  assert.equal(write.status, 503);
  assert.match(write.headers.get("Content-Type"), /application\/json/);
  const body = await write.json();
  assert.equal(body.code, "D1_DAILY_WRITE_LIMIT");
  assert.match(body.error, /a consulta continua/);
  assert.match(body.error, /21h em Brasília/);
  // Sair limpa o cookie mesmo sem gravar.
  const logout = await blocked.call("/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN } });
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get("Set-Cookie"), /Max-Age=0/);
});

test("gravação recusada pelo banco vira 503 com o código da cota (não 400 com a mensagem crua do D1)", async () => {
  const cookie = sessionCookie(await client().login(ADMIN));
  const warm = client({ DB: writesRefused({ warm: true }) });
  const headers = { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" };
  const original = console.error;
  console.error = () => {};
  try {
    const attempts = [
      ["/api/checks?id=consumo:bc22x-1268", { id: "consumo:bc22x-1268", keys: ["19000002315|X|PCS"], checked: true }],
      ["/api/checks?id=consumo:bc22x-1268", { id: "consumo:bc22x-1268", clear: true }],
      ["/api/op-status?id=consumo:bc22x-1268", { id: "consumo:bc22x-1268", op: "19000002315", status: "waiting" }],
      ["/api/data", { id: "1500", name: "Depósito 1500", revision: "", source: "teste", version: "seed", rows: [{ material: "000123-A", quantity: 1, value: 1, unit: "UN" }] }],
      ["/api/part-flags?id=consumo:bc22x-1268", { id: "consumo:bc22x-1268", material: "000123-A", kit: true }],
    ];
    for (const [route, body] of attempts) {
      const response = await warm.call(route, { method: "POST", headers, body: JSON.stringify(body) });
      assert.equal(response.status, 503, route);
      const payload = await response.json();
      assert.equal(payload.code, "D1_DAILY_WRITE_LIMIT", route);
      assert.doesNotMatch(payload.error, /free tier|D1_ERROR/, "sem a mensagem técnica em inglês");
    }
  } finally {
    console.error = original;
  }
});

test("versão nova publicada num dia sem cota: as tabelas novas ainda não existem e a consulta continua", async () => {
  // Banco como a MB51-79 deixou: sem manual_check_pages, chassis_parts, chassis_control nem part_flags.
  for (const sql of [
    "CREATE TABLE portal_sessions(token_hash TEXT PRIMARY KEY, password_tag TEXT NOT NULL, expires INTEGER NOT NULL)",
    "CREATE TABLE portal_attempts(ip_hash TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL)",
    "CREATE TABLE portal_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)",
    "CREATE TABLE datasets (id TEXT PRIMARY KEY NOT NULL,generation TEXT NOT NULL,metadata TEXT NOT NULL,updated_at TEXT NOT NULL)",
    "CREATE TABLE entries (dataset TEXT NOT NULL,generation TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(dataset,generation,id))",
    "CREATE INDEX entries_generation ON entries(dataset,generation)",
    "CREATE TABLE manual_checks (dataset TEXT NOT NULL,row_key TEXT NOT NULL,marked_by TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,row_key))",
    "CREATE INDEX manual_checks_dataset ON manual_checks(dataset)",
    "CREATE TABLE manual_check_state (dataset TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL)",
    "CREATE TABLE op_statuses (dataset TEXT NOT NULL,op TEXT NOT NULL,status TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(dataset,op))",
    "CREATE TABLE op_status_state (dataset TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL)",
  ]) await old.prepare(sql).run();
  const id = "consumo:antes-da-cota";
  await old.batch([
    old.prepare("INSERT INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)").bind(id, "g1", JSON.stringify({ id, name: "BC22X", revision: "BOM 1363", ops: ["19000008001"] }), "2026-10-13"),
    old.prepare("INSERT INTO entries(dataset,generation,id,payload) VALUES(?,?,?,?)").bind(id, "g1", "0", JSON.stringify({ id: "1", material: "OLD-1", description: "Peça", unit: "PCS", classification: "C", required: 1, consumption: { "19000008001": 0 } })),
    old.prepare("INSERT INTO manual_checks(dataset,row_key,marked_by,updated_at) VALUES(?,?,?,?)").bind(id, "19000008001|OLD-1|PCS", "admin", "2026-10-13T12:00:00.000Z"),
  ]);
  const blocked = client({ DB: writesRefused({ base: old }) });
  const cookie = sessionCookie(await blocked.login(ADMIN));
  assert.equal(await blocked.role(cookie), "admin");
  const get = async (route) => { const response = await blocked.call(route, { headers: { Cookie: cookie } }); assert.equal(response.status, 200, route); return response.json(); };
  assert.deepEqual((await get("/api/checks?id=" + encodeURIComponent(id))).checks, { "19000008001|OLD-1|PCS": true }, "marcações antigas aparecem");
  assert.equal((await get("/api/data?id=" + encodeURIComponent(id))).rows[0].material, "OLD-1");
  assert.equal((await get("/api/chassis")).control, null);
  assert.deepEqual((await get("/api/part-flags?id=" + encodeURIComponent(id))).flags, []);
  assert.equal((await get("/api/op-status?id=" + encodeURIComponent(id))).revision, 0);
  // Depois da renovação da cota, a primeira gravação cria as tabelas novas e converte as marcações.
  const restored = client({ DB: old });
  // O segredo das sessões assinadas nasce na renovação: quem entrou sem cota entra de novo uma vez.
  assert.notEqual(await restored.role(cookie), "admin");
  const again = sessionCookie(await restored.login(ADMIN));
  assert.match(again, /^__Host-portal_session=[a-f0-9]{64}$/);
  const marked = await restored.call("/api/checks?id=" + encodeURIComponent(id), { method: "POST", headers: { Cookie: again, Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ id, keys: ["19000008001|NOVO|PCS"], checked: true }) });
  assert.equal(marked.status, 200);
  assert.equal((await marked.json()).count, 2);
  assert.equal((await old.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('entries_generation','manual_checks_dataset')").first()).n, 0, "índices repetidos removidos");
});

test("sessão assinada: adulterada, vencida, longa demais, senha trocada ou Encerrar sessões param de valer", async () => {
  const blocked = client({ DB: writesRefused() });
  const cookie = sessionCookie(await blocked.login(ADMIN));
  const value = cookie.split("=")[1];
  const [, nonce, expires, signature] = value.split(".");
  const flipped = signature.slice(0, -1) + (signature.endsWith("0") ? "1" : "0");
  assert.notEqual(await blocked.role(`__Host-portal_session=s.${nonce}.${expires}.${flipped}`), "admin", "assinatura adulterada");
  assert.notEqual(await blocked.role(`__Host-portal_session=s.${nonce}.${Number(expires) + 1000}.${signature}`), "admin", "prazo alterado");
  const secret = await epoch();
  const forge = (when) => `__Host-portal_session=s.${nonce}.${when}.${hmac(ADMIN, `s.${nonce}.${when}.${secret}`)}`;
  assert.equal(await blocked.role(forge(Date.now() + 60_000)), "admin", "a conta do teste é a mesma do Worker");
  assert.notEqual(await blocked.role(forge(Date.now() - 1000)), "admin", "vencida");
  assert.notEqual(await blocked.role(forge(Date.now() + 40 * 86_400_000)), "admin", "prazo maior que o permitido");
  assert.notEqual(await blocked.role(`__Host-portal_session=s.${nonce}.${expires}.${hmac(ADMIN, `s.${nonce}.${expires}.0`)}`), "admin", "sem o segredo do banco não se fabrica sessão");
  assert.notEqual(await client({ PORTAL_PASSWORD: ADMIN + "-nova" }).role(cookie), "admin", "trocar a senha encerra a sessão assinada");
  // Encerrar sessões (com o banco gravando): troca o segredo; quem pediu continua dentro com sessão nova.
  const ended = await client().call("/api/access", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ action: "end-sessions" }) });
  assert.equal(ended.status, 200);
  assert.notEqual(await epoch(), secret);
  const renewed = sessionCookie(ended);
  assert.match(renewed, /^__Host-portal_session=[a-f0-9]{64}$/, "com o banco gravando, a sessão nova é a normal");
  assert.equal(await client().role(renewed), "admin");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.notEqual(await client({ DB: { prepare: (sql) => db.prepare(sql), batch: (list) => db.batch(list) } }).role(cookie), "admin", "a sessão assinada antiga para de valer");
});

test("tentativas de senha contam na memória quando o banco não grava", async () => {
  const blocked = client({ DB: writesRefused() });
  const address = "203.0.113.250";
  for (let i = 0; i < 10; i++) assert.equal((await blocked.login("senha-errada-" + i, address)).status, 401);
  const locked = await blocked.login(ADMIN, address);
  assert.equal(locked.status, 429, "força bruta continua bloqueada");
  assert.equal(locked.headers.get("Retry-After"), "900");
});

test("erro do servidor numa navegação vira página com o caminho de volta; a API continua em JSON", async () => {
  const broken = { prepare() { throw Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."); }, batch() { throw Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."); } };
  const original = console.error;
  console.error = () => {};
  try {
    const { call } = client({ DB: broken });
    const page = await call("/auth/login", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }, body: "password=x" });
    assert.equal(page.status, 503);
    assert.match(page.headers.get("Content-Type"), /text\/html/);
    const html = await page.text();
    assert.match(html, /cota diária de leitura/);
    assert.match(html, /href="\/entrar"/, "Tentar de novo volta para a entrada");
    assert.match(html, /D1_DAILY_READ_LIMIT/);
    assert.doesNotMatch(html, /"error"|"code"/, "nada de JSON cru na tela");
    const sneaky = await (await call("//evil.example/x", { headers: { Accept: "text/html" } })).text();
    assert.doesNotMatch(sneaky, /href="\/\/evil/, "o botão de voltar nunca leva para outro site");
    const english = await call("/?lang=en", { headers: { Accept: "text/html" } });
    assert.match(await english.text(), /temporarily limited/);
    const api = await call("/api/data");
    assert.match(api.headers.get("Content-Type"), /application\/json/);
    assert.equal((await api.json()).code, "D1_DAILY_READ_LIMIT");
  } finally {
    console.error = original;
  }
});

test("marcar 30 mil itens grava algumas centenas de linhas (no formato antigo eram ~90 mil)", async () => {
  const dataset = "consumo:cota-30mil";
  const ops = Array.from({ length: 40 }, (_, i) => String(19000005000 + i));
  const keys = ops.flatMap((op) => Array.from({ length: 750 }, (_, i) => `${op}|M-${String(i).padStart(4, "0")}|PCS`));
  const meter = metered();
  // Como a tela envia: ordenado por OP, 5.000 por vez.
  const sorted = [...keys].sort();
  for (let i = 0; i < sorted.length; i += 5000) await storage.updateManualChecks(meter, dataset, sorted.slice(i, i + 5000), true, "admin");
  console.log(`  30.000 marcações: ${meter.total.written} linhas gravadas`);
  assert.ok(meter.total.written < 1000, `gravou ${meter.total.written} linhas`);
  const listed = await storage.listManualChecks(db, dataset);
  assert.equal(listed.count, 30000);
  assert.equal(listed.checks[keys[12345]], true);
  // Desmarcar 1 item grava 1 página + a revisão.
  meter.total.written = 0;
  const one = await storage.updateManualChecks(meter, dataset, [keys[7]], false, "admin");
  assert.ok(meter.total.written <= 3, `desmarcar 1 gravou ${meter.total.written}`);
  assert.equal(one.count, 29999);
  assert.equal((await storage.listManualChecks(db, dataset)).checks[keys[7]], undefined);
  // Marcar de novo o que já está marcado não muda nada nem duplica.
  await storage.updateManualChecks(db, dataset, [keys[8], keys[8]], true, "admin");
  assert.equal((await storage.listManualChecks(db, dataset)).count, 29999);
  // Limpar tudo: uma linha por página.
  meter.total.written = 0;
  await storage.clearManualChecks(meter, dataset);
  console.log(`  limpar 29.999 marcações: ${meter.total.written} linhas gravadas`);
  assert.ok(meter.total.written <= 170, `limpar gravou ${meter.total.written}`);
  assert.equal((await storage.listManualChecks(db, dataset)).count, 0);
  // Páginas pequenas: cada uma cabe num comando da cópia do banco (100 KB).
  await storage.updateManualChecks(db, dataset, sorted.slice(0, 5000), true, "admin");
  const biggest = await db.prepare("SELECT MAX(LENGTH(marks)) AS size FROM manual_check_pages WHERE dataset=?").bind(dataset).first();
  assert.ok(biggest.size < 90_000, `página com ${biggest.size} caracteres`);
});

test("a página de cada chave não muda entre versões (as marcações salvas dependem dela)", () => {
  assert.deepEqual(
    ["19000000123|001-A|PCS", "19000000123|16125736-00|PCS", "19000002315|0000123-00|KG", "sem-op", "19000000123|002-B|PCS", "19000000123|003-C|PCS"].map(storage.checkPage),
    ["19000000123#1", "19000000123#0", "19000002315#0", "#0", "19000000123#3", "19000000123#2"],
  );
  // Os 4 grupos de uma OP ficam equilibrados.
  const groups = [0, 0, 0, 0];
  for (const row of require(root + "/data/seed.json").models[0].rows) groups[Number(storage.checkPage(`19000000123|${row.material}|${row.unit}`).split("#")[1])]++;
  assert.ok(Math.min(...groups) > 100, groups.join("/"));
});

test("marcações antigas (uma linha por item) aparecem e passam para as páginas na primeira alteração", async () => {
  const dataset = "consumo:cota-legado";
  const legacy = Array.from({ length: 2000 }, (_, i) => `${19000006000 + (i % 5)}|L-${i}|PCS`);
  for (let i = 0; i < legacy.length; i += 100) await db.batch(legacy.slice(i, i + 100).map((key) => db.prepare("INSERT INTO manual_checks(dataset,row_key,marked_by,updated_at) VALUES(?,?,?,?)").bind(dataset, key, "admin", "2026-10-01T10:00:00.000Z")));
  assert.equal((await storage.listManualChecks(db, dataset)).count, 2000, "lidas sem conversão");
  assert.equal(await storage.manualChecksRevision(db, dataset), 1);
  const meter = metered();
  const changed = await storage.updateManualChecks(meter, dataset, ["19000006000|NOVO|PCS"], true, "admin");
  console.log(`  conversão de 2.000 marcações antigas + 1 nova: ${meter.total.written} linhas gravadas`);
  assert.ok(meter.total.written < 100, `converter gravou ${meter.total.written}`);
  assert.equal(changed.count, 2001);
  assert.equal(changed.revision, 2, "quem leu a revisão 1 (formato antigo) relê a lista");
  const after = await storage.listManualChecks(db, dataset);
  assert.equal(after.count, 2001);
  assert.ok(after.checks[legacy[1999]] && after.checks["19000006000|NOVO|PCS"]);
  // Desmarcar uma antiga tira dela de verdade (a linha antiga fica ignorada).
  await storage.updateManualChecks(db, dataset, [legacy[0]], false, "admin");
  assert.equal((await storage.listManualChecks(db, dataset)).checks[legacy[0]], undefined);
  // Converter de novo não acontece (o marcador já existe): nada volta.
  await storage.updateManualChecks(db, dataset, ["19000006001|OUTRO|PCS"], true, "admin");
  const again = await storage.listManualChecks(db, dataset);
  assert.equal(again.count, 2001);
  assert.equal(again.checks[legacy[0]], undefined);
  await storage.clearManualChecks(db, dataset);
  assert.equal((await storage.listManualChecks(db, dataset)).count, 0, "limpar ignora as linhas antigas sem apagar uma por uma");
});

test("importar uma BOM de 579 linhas grava poucas dezenas de linhas, e a leitura volta igual", async () => {
  const seed = require(root + "/data/seed.json").models[0];
  const meter = metered();
  const first = await storage.save(meter, { id: "consumo:cota-bom", name: "BC22X", revision: "BOM 1268", source: "teste", version: "new", ops: seed.ops, rows: seed.rows });
  console.log(`  importar BOM de ${seed.rows.length} linhas: ${meter.total.written} linhas gravadas (antes ~${seed.rows.length * 3})`);
  assert.ok(meter.total.written < 60, `importar gravou ${meter.total.written}`);
  const back = await storage.read(db, "consumo:cota-bom");
  assert.deepEqual(back.rows, seed.rows);
  const blocks = await db.prepare("SELECT COUNT(*) AS n,MAX(LENGTH(CAST(payload AS BLOB))) AS size FROM entries WHERE dataset=?").bind("consumo:cota-bom").first();
  assert.ok(blocks.n > 1 && blocks.n < 20, `${blocks.n} blocos`);
  assert.ok(blocks.size <= 90_000, `bloco com ${blocks.size} bytes`);
  // Reimportar: troca os blocos e apaga a versão anterior.
  meter.total.written = 0;
  const second = await storage.save(meter, { ...first, rows: seed.rows.slice(0, 500), version: first.version });
  assert.ok(meter.total.written < 60, `reimportar gravou ${meter.total.written}`);
  assert.equal((await storage.read(db, "consumo:cota-bom")).rows.length, 500);
  assert.equal((await db.prepare("SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset=?").bind("consumo:cota-bom").first()).n, 1);
  // Apagar a BOM informa os itens (não os blocos) e as marcações.
  await storage.updateManualChecks(db, "consumo:cota-bom", [`${seed.ops[0]}|${seed.rows[0].material}|${seed.rows[0].unit}`], true, "admin");
  const removed = await storage.removeDataset(db, "consumo:cota-bom", second.version);
  assert.equal(removed.rows, 500);
  assert.equal(removed.checks, 1);
  for (const table of ["entries", "manual_checks", "manual_check_pages", "manual_check_state"]) assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE dataset=?`).bind("consumo:cota-bom").first()).n, 0, table);
});

test("base gravada no formato antigo (um item por linha) continua legível e nas consultas de material", async () => {
  const id = "consumo:cota-antiga";
  const rows = [
    { id: "1", material: "ANT-0001", description: "Item antigo um", unit: "PCS", classification: "C", required: 1, consumption: { "19000007100": 1 } },
    { id: "2", material: "ANT-0002", description: "Item antigo dois", unit: "PCS", classification: "B", required: 2, consumption: { "19000007100": 0 } },
  ];
  await db.batch([
    db.prepare("INSERT INTO datasets(id,generation,metadata,updated_at) VALUES(?,?,?,?)").bind(id, "g-antiga", JSON.stringify({ id, name: "BC-ANT", revision: "R1", ops: ["19000007100"] }), "2026-10-01"),
    ...rows.map((row, index) => db.prepare("INSERT INTO entries(dataset,generation,id,payload) VALUES(?,?,?,?)").bind(id, "g-antiga", String(index), JSON.stringify(row))),
  ]);
  assert.deepEqual((await storage.read(db, id)).rows, rows);
  // As consultas por material (Scrap Form e Dossiê) acham o item nos dois formatos.
  await storage.save(db, { id: "consumo:cota-nova", name: "BC-NOVA", revision: "R2", source: "teste", version: "new", ops: ["19000007200"], rows: [{ id: "1", material: "NOVO-0001", description: "Item novo", unit: "PCS", classification: "A", required: 3, consumption: { "19000007200": 1 } }] });
  const cookie = sessionCookie(await client().login(ADMIN));
  const lookups = async (route, code) => (await (await client().call(`${route}?lookup=${code}`, { headers: { Cookie: cookie } })).json()).materials[code];
  assert.equal((await lookups("/api/scrap-forms", "ANT-0002")).description, "Item antigo dois");
  assert.equal((await lookups("/api/scrap-forms", "NOVO-0001")).boms[0].classification, "A");
  assert.equal((await lookups("/api/dossies", "ANT-0001"))[0].name, "BC-ANT");
  assert.equal((await lookups("/api/dossies", "NOVO-0001"))[0].required, 3);
});

test("controle de chassis em blocos de até 90 KB (o formato antigo, numa linha só, continua legível)", async () => {
  const { call, login } = client();
  const cookie = sessionCookie(await login(ADMIN));
  const rows = Array.from({ length: 5000 }, (_, i) => [i + 1, `TESTE${String(i).padStart(10, "0")}`, "BC22LE", `DWB${1300 + (i % 50)}`, String(1 + (i % 2)), "2026-10-06T15:30", "2026-10-07"]);
  const saved = await call("/api/chassis", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ fileName: "controle.xlsx", rows }) });
  assert.equal(saved.status, 200);
  const parts = await db.prepare("SELECT COUNT(*) AS n,MAX(LENGTH(payload)) AS size FROM chassis_parts").first();
  assert.ok(parts.n > 1 && parts.size <= 90_000, `${parts.n} blocos, maior com ${parts.size}`);
  const read = await (await call("/api/chassis", { headers: { Cookie: cookie } })).json();
  assert.equal(read.control.total, 5000);
  assert.deepEqual(read.control.rows, rows);
  // Importado por uma versão anterior: a lista inteira em chassis_control.payload.
  await db.prepare("UPDATE chassis_control SET payload=?,total=? WHERE id='controle'").bind(JSON.stringify(rows.slice(0, 3)), 3).run();
  assert.deepEqual((await (await call("/api/chassis", { headers: { Cookie: cookie } })).json()).control.rows, rows.slice(0, 3));
});
