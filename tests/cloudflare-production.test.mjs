import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { credentials, inspectProduction, productionConfig, bindingSnapshot } from "../scripts/cloudflare-production.mjs";

const accountId = "a".repeat(32);
const databaseId = "11111111-2222-3333-4444-555555555555";
const base = { name: "controlofproduction", keep_vars: true, vars: { REQUIRE_PASSWORD: "false" }, assets: { directory: "./dist", binding: "ASSETS" }, ai: { binding: "AI" }, d1_databases: [{ binding: "DB", database_name: "controle-producao-db" }] };
const live = () => ({ accountId, subdomain: "wesleyoriginal31", bindings: [{ type: "d1", name: "DB", database_id: databaseId }, { type: "assets", name: "ASSETS" }] });

test("CLI sem credenciais falha explicitamente, sem publicar ou esconder o motivo", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/cloudflare-production.mjs", import.meta.url)), "--check"], { encoding: "utf8", env: { ...process.env, CLOUDFLARE_API_TOKEN: "", CLOUDFLARE_ACCOUNT_ID: "" } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Publicação não realizada: configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID/);
});

test("exige credenciais completas e ID de conta válido", () => {
  for (const env of [{}, { CLOUDFLARE_API_TOKEN: "test-only" }, { CLOUDFLARE_API_TOKEN: "test-only", CLOUDFLARE_ACCOUNT_ID: "incorrect" }]) assert.throws(() => credentials(env), /CLOUDFLARE_ACCOUNT_ID/);
  assert.deepEqual(credentials({ CLOUDFLARE_API_TOKEN: " test-only ", CLOUDFLARE_ACCOUNT_ID: accountId }), { token: "test-only", accountId });
});

test("conta antiga é bloqueada antes de consultar ou alterar Worker", async () => {
  const calls = [];
  await assert.rejects(inspectProduction({ accountId, token: "test-only" }, async (url, init) => {
    calls.push({ url, method: init.method });
    return Response.json({ success: true, result: { subdomain: "ribero731" } });
  }), /Conta incorreta/);
  assert.deepEqual(calls, [{ url: `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/subdomain`, method: "GET" }]);
});

test("preflight lê somente a conta e o Worker correto", async () => {
  const calls = [];
  const result = await inspectProduction({ accountId, token: "test-only" }, async (url, init) => {
    calls.push({ url, method: init.method });
    return Response.json({ success: true, result: url.endsWith("/subdomain") ? { subdomain: "wesleyoriginal31" } : { bindings: live().bindings } });
  });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.method === "GET"));
  assert.ok(calls[1].url.endsWith("/workers/scripts/controlofproduction/settings"));
  assert.deepEqual(result, live());
});

test("erro de acesso interrompe o preflight sem publicar", async () => {
  await assert.rejects(inspectProduction({ accountId, token: "test-only" }, async () => new Response("Forbidden", { status: 403 })), /HTTP 403/);
  await assert.rejects(inspectProduction({ accountId, token: "test-only" }, async () => Response.json({ success: false })), /não confirmou/);
});

test("reutiliza o ID do D1 existente, sem provisionar pelo nome", () => {
  const config = productionConfig(base, live());
  assert.deepEqual(config.d1_databases, [{ binding: "DB", database_id: databaseId }]);
  assert.equal(config.account_id, accountId);
  assert.equal(config.name, "controlofproduction");
  assert.deepEqual(base.d1_databases, [{ binding: "DB", database_name: "controle-producao-db" }]);
});

test("aceita o campo id legado retornado pela API de D1", () => {
  const state = live(); state.bindings[0] = { type: "d1", name: "DB", id: databaseId };
  assert.equal(productionConfig(base, state).d1_databases[0].database_id, databaseId);
});

test("bloqueia outro Worker, outra conta ou ausência do D1 DB", () => {
  assert.throws(() => productionConfig({ ...base, name: "controle-de-produ-o-wesley" }, live()), /incorretos/);
  assert.throws(() => productionConfig(base, { ...live(), subdomain: "ribero731" }), /incorretos/);
  assert.throws(() => productionConfig(base, { ...live(), bindings: [{ type: "assets", name: "ASSETS" }] }), /não tem D1/);
  assert.throws(() => productionConfig(base, { ...live(), bindings: [{ type: "d1", name: "DB" }] }), /ID válido/);
});

test("bloqueia um ID de D1 configurado que difere de produção", () => {
  assert.throws(() => productionConfig({ ...base, d1_databases: [{ binding: "DB", database_id: "different" }] }, live()), /difere de produção/);
});

test("preserva R2, KV, serviços e AI existentes", () => {
  const state = live();
  state.bindings.push({ type: "r2_bucket", name: "PDFS", bucket_name: "pdfs-existentes", jurisdiction: "eu" }, { type: "kv_namespace", name: "CACHE", namespace_id: "b".repeat(32) }, { type: "service", name: "HELPER", service: "existing-helper", environment: "production", entrypoint: "Helper" }, { type: "ai", name: "AI" });
  const config = productionConfig(base, state);
  assert.deepEqual(config.r2_buckets, [{ binding: "PDFS", bucket_name: "pdfs-existentes", jurisdiction: "eu" }]);
  assert.deepEqual(config.kv_namespaces, [{ binding: "CACHE", id: "b".repeat(32) }]);
  assert.deepEqual(config.services, [{ binding: "HELPER", service: "existing-helper", environment: "production", entrypoint: "Helper" }]);
  assert.deepEqual(config.ai, { binding: "AI" });
});

test("preserva variáveis remotas e nomes de secrets sem copiar seus valores", () => {
  const state = live();
  state.bindings.push({ type: "plain_text", name: "REQUIRE_PASSWORD", text: "true" }, { type: "json", name: "OPTIONS", json: '{"active":true}' }, { type: "secret_text", name: "PORTAL_PASSWORD" });
  const config = productionConfig(base, state);
  assert.equal(config.keep_vars, true);
  assert.deepEqual(config.vars, {}, "keep_vars mantém os valores remotos sem gravá-los no arquivo");
  assert.equal(JSON.stringify(config).includes("PORTAL_PASSWORD"), false);
});

test("não remove bindings desconhecidos, repetidos ou assets incompatíveis", () => {
  assert.throws(() => productionConfig(base, { ...live(), bindings: [...live().bindings, { type: "durable_object_namespace", name: "STATE" }] }), /Nenhum recurso será removido/);
  assert.throws(() => productionConfig(base, { ...live(), bindings: [...live().bindings, live().bindings[0]] }), /duplicado/);
  assert.throws(() => productionConfig(base, { ...live(), bindings: live().bindings.slice(0, 1) }), /arquivos do Worker/);
});

test("detecta alterações concorrentes de bindings sem depender da ordem retornada", () => {
  assert.equal(bindingSnapshot(live().bindings), bindingSnapshot(live().bindings.reverse()));
  const changed = live(); changed.bindings[0].database_id = "22222222-2222-3333-4444-555555555555";
  assert.notEqual(bindingSnapshot(live().bindings), bindingSnapshot(changed.bindings));
});
