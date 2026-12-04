import { readFile, writeFile, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const TARGET = Object.freeze({
  worker: "controlofproduction",
  accountId: "c62f84f873931ae2519e8d37b4b7bf25",
  databaseId: "559ead9a-3606-4763-87a2-4f23055c5050",
  databaseName: "controle-producao-db",
  subdomain: "ribero731",
  origin: "https://controlofproduction.ribero731.workers.dev",
});
class ProductionError extends Error {}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function credentials(env) {
  const token = env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!token || !accountId) throw new ProductionError("Publicação não realizada: configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID da conta de ribero731 no ambiente de publicação.");
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new ProductionError("CLOUDFLARE_ACCOUNT_ID inválido. Use o ID da conta que contém controlofproduction.");
  if (accountId !== TARGET.accountId) throw new ProductionError("Conta incorreta. Use o ID de ribero731, sem alterar a conta de origem.");
  return { token, accountId };
}

// Somente leitura: não cria bancos, não executa SQL e não transfere PDFs.
export async function inspectProduction(auth, fetcher = fetch) {
  if (auth.accountId !== TARGET.accountId) throw new ProductionError("Conta incorreta. Publicação bloqueada.");
  async function get(path) {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/${path}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new ProductionError(`Não foi possível conferir o Worker existente (HTTP ${response.status}). Nenhum deploy foi feito.`);
    const body = await response.json();
    if (!body.success || !body.result) throw new ProductionError("O Cloudflare não confirmou a configuração existente. Publicação interrompida.");
    return body.result;
  }
  const { subdomain } = await get("workers/subdomain");
  if (subdomain !== TARGET.subdomain) throw new ProductionError(`Conta incorreta: a publicação exige ${TARGET.subdomain}.workers.dev. Nenhum Worker foi alterado.`);
  const settings = await get(`workers/scripts/${TARGET.worker}/settings`);
  // O assistente da Cloudflare cria o D1 e um Worker inicial ainda sem vínculos.
  if (Array.isArray(settings.bindings) && settings.bindings.length === 0) {
    const db = await get(`d1/database/${TARGET.databaseId}`);
    if (db.uuid !== TARGET.databaseId || db.name !== TARGET.databaseName) {
      throw new ProductionError("O D1 de destino não foi confirmado. Nenhum banco será criado.");
    }
    return { accountId: auth.accountId, subdomain, bindings: [], initialDatabaseId: db.uuid };
  }
  return { accountId: auth.accountId, subdomain, bindings: settings.bindings };
}

export function productionConfig(base, live) {
  if (base.name !== TARGET.worker || live.subdomain !== TARGET.subdomain) throw new ProductionError("Worker ou conta incorretos. A publicação foi bloqueada.");
  if (live.accountId !== TARGET.accountId || base.account_id !== TARGET.accountId) throw new ProductionError("ID da conta não confirmado.");
  if (base.d1_databases?.length !== 1 || base.d1_databases[0].binding !== "DB" || base.d1_databases[0].database_id !== TARGET.databaseId || base.d1_databases[0].database_name !== TARGET.databaseName) throw new ProductionError("O D1 configurado difere de produção.");
  if (base.assets?.binding !== "ASSETS" || base.assets.directory !== "./dist" || base.assets.run_worker_first !== true) throw new ProductionError("Arquivos do Worker incompatíveis.");
  if (!Array.isArray(live.bindings)) throw new ProductionError("Bindings de produção não confirmados.");
  const config = structuredClone(base);
  config.account_id = live.accountId;
  config.keep_vars = true;
  if (live.bindings.length === 0 && live.initialDatabaseId === TARGET.databaseId) {
    if (config.vars?.REQUIRE_PASSWORD !== "true" || config.ai?.binding !== "AI") throw new ProductionError("A primeira publicação exige consulta fechada e AI.");
    config.vars = { REQUIRE_PASSWORD: "true" };
    config.d1_databases = [{ binding: "DB", database_id: TARGET.databaseId }];
    return config;
  }
  // Reutiliza os recursos ligados ao Worker em produção, inclusive seus IDs.
  for (const key of ["d1_databases", "r2_buckets", "kv_namespaces", "services", "ai"]) delete config[key];
  config.vars = {};
  const names = new Set();
  for (const binding of live.bindings) {
    if (!binding.name || names.has(binding.name)) throw new ProductionError("Binding de produção ausente ou duplicado. Publicação bloqueada.");
    names.add(binding.name);
    switch (binding.type) {
      case "d1": {
        const id = binding.database_id || binding.id;
        if (!uuid.test(id || "")) throw new ProductionError("O D1 existente não informou um ID válido. Não será criado outro banco.");
        const configured = base.d1_databases?.find((item) => item.binding === binding.name);
        if (configured?.database_id && configured.database_id !== id) throw new ProductionError("O ID do D1 do arquivo difere de produção. Publicação bloqueada.");
        (config.d1_databases ??= []).push({ binding: binding.name, database_id: id });
        break;
      }
      case "r2_bucket":
        if (!binding.bucket_name) throw new ProductionError("Bucket R2 não confirmado.");
        (config.r2_buckets ??= []).push({ binding: binding.name, bucket_name: binding.bucket_name, ...(binding.jurisdiction ? { jurisdiction: binding.jurisdiction } : {}) });
        break;
      case "kv_namespace":
        if (!/^[a-f0-9]{32}$/i.test(binding.namespace_id || "")) throw new ProductionError("Namespace KV não confirmado.");
        (config.kv_namespaces ??= []).push({ binding: binding.name, id: binding.namespace_id });
        break;
      case "service":
        if (!binding.service) throw new ProductionError("Worker vinculado não confirmado.");
        (config.services ??= []).push({ binding: binding.name, service: binding.service, ...(binding.environment ? { environment: binding.environment } : {}), ...(binding.entrypoint ? { entrypoint: binding.entrypoint } : {}) });
        break;
      case "ai":
        if (config.ai) throw new ProductionError("Mais de um binding AI. Conferência manual necessária.");
        config.ai = { binding: binding.name };
        break;
      case "assets":
        if (binding.name !== base.assets?.binding) throw new ProductionError("Binding dos arquivos do site difere de produção.");
        break;
      case "plain_text":
      case "json":
        // keep_vars preserva os valores remotos, sem copiá-los ao disco/log.
        break;
      case "secret_text":
      case "secret_key":
        // Wrangler preserva secrets existentes. Nunca copia o valor ao arquivo.
        break;
      default:
        throw new ProductionError(`Binding ${binding.type} exige conferência antes de publicar. Nenhum recurso será removido.`);
    }
  }
  if (!config.d1_databases?.some((binding) => binding.binding === "DB")) throw new ProductionError("O Worker existente não tem D1 no binding DB. Não será criado outro banco.");
  if (!live.bindings.some((binding) => binding.type === "assets" && binding.name === base.assets?.binding)) throw new ProductionError("Os arquivos do Worker existente não foram confirmados.");
  return config;
}

export function bindingSnapshot(bindings) {
  return JSON.stringify(bindings.map((binding) => Object.fromEntries(Object.entries(binding).sort(([a], [b]) => a.localeCompare(b)))).sort((a, b) => a.name.localeCompare(b.name)));
}

export function checkPublication(base, live, published) {
  // A primeira publicação deve instalar exatamente os quatro vínculos previstos.
  productionConfig(base, published);
  if (live.initialDatabaseId === TARGET.databaseId && live.bindings.length === 0) {
    const bindings = published.bindings;
    if (bindings.length !== 4 || !bindings.some(b => b.name === "AI" && b.type === "ai") ||
        !bindings.some(b => b.name === "REQUIRE_PASSWORD" && b.type === "plain_text" && b.text === "true")) {
      throw new ProductionError("Confira os vínculos e a consulta fechada após a primeira publicação.");
    }
    return;
  }
  if (bindingSnapshot(published.bindings) !== bindingSnapshot(live.bindings)) throw new ProductionError("A publicação terminou, mas os vínculos precisam de conferência. Não execute outra publicação.");
}

async function main() {
  const flags = process.argv.slice(2);
  if (flags.some((flag) => flag !== "--check")) throw new ProductionError("Opção de publicação não reconhecida.");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const parsed = ts.parseConfigFileTextToJson("wrangler.jsonc", await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  if (parsed.error) throw new ProductionError("wrangler.jsonc inválido. Publicação interrompida.");
  const auth = credentials({ ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID || parsed.config.account_id });
  const live = await inspectProduction(auth);
  const config = productionConfig(parsed.config, live);
  console.log(`Destino confirmado: ${TARGET.origin}. ${live.initialDatabaseId ? "Primeira publicação com D1 existente e consulta fechada." : "Vínculos existentes preservados."}`);
  if (flags.includes("--check")) return;
  const filename = `${root}wrangler.production.generated.json`;
  const wrangler = `${root}node_modules/wrangler/bin/wrangler.js`;
  function run(args) {
    const result = spawnSync(process.execPath, [wrangler, ...args, "--config", filename, "--experimental-provision=false"], { cwd: root, stdio: "inherit", env: { ...process.env, CLOUDFLARE_API_TOKEN: auth.token, CLOUDFLARE_ACCOUNT_ID: auth.accountId } });
    if (result.error || result.status !== 0) throw new ProductionError("Wrangler não concluiu a etapa de publicação. Confira o log anterior.");
  }
  await writeFile(filename, JSON.stringify(config, null, 2), { mode: 0o600, flag: "wx" });
  try {
    run(["deploy", "--dry-run"]);
    const current = await inspectProduction(auth);
    if (current.initialDatabaseId !== live.initialDatabaseId || bindingSnapshot(current.bindings) !== bindingSnapshot(live.bindings)) throw new ProductionError("Os bindings foram alterados durante os testes. Publicação interrompida; confira a configuração atual.");
    run(["deploy"]);
    const published = await inspectProduction(auth);
    checkPublication(parsed.config, live, published);
    console.log(`Publicado: ${TARGET.origin}. Bindings conferidos após a publicação.`);
  } finally {
    await unlink(filename);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof ProductionError ? error.message : "Falha ao conferir ou publicar no Cloudflare. Consulte a etapa anterior; as credenciais não foram exibidas.");
    process.exitCode = 1;
  });
}
