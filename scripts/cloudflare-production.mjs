import { readFile, writeFile, unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const TARGET = Object.freeze({
  worker: "controlofproduction",
  subdomain: "wesleyoriginal31",
  origin: "https://controlofproduction.wesleyoriginal31.workers.dev",
});
class ProductionError extends Error {}
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function credentials(env) {
  const token = env.CLOUDFLARE_API_TOKEN?.trim();
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  if (!token || !accountId) throw new ProductionError("Publicação não realizada: configure CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID da conta de wesleyoriginal31 no ambiente de publicação.");
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new ProductionError("CLOUDFLARE_ACCOUNT_ID inválido. Use o ID da conta que contém controlofproduction.");
  return { token, accountId };
}

// Somente leitura: não cria bancos, não executa SQL e não transfere PDFs.
export async function inspectProduction(auth, fetcher = fetch) {
  async function get(path) {
    const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${auth.accountId}/workers/${path}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new ProductionError(`Não foi possível conferir o Worker existente (HTTP ${response.status}). Nenhum deploy foi feito.`);
    const body = await response.json();
    if (!body.success || !body.result) throw new ProductionError("O Cloudflare não confirmou a configuração existente. Publicação interrompida.");
    return body.result;
  }
  const { subdomain } = await get("subdomain");
  if (subdomain !== TARGET.subdomain) throw new ProductionError(`Conta incorreta: a publicação exige ${TARGET.subdomain}.workers.dev. Nenhum Worker foi alterado.`);
  const settings = await get(`scripts/${TARGET.worker}/settings`);
  return { accountId: auth.accountId, subdomain, bindings: settings.bindings };
}

export function productionConfig(base, live) {
  if (base.name !== TARGET.worker || live.subdomain !== TARGET.subdomain) throw new ProductionError("Worker ou conta incorretos. A publicação foi bloqueada.");
  if (!/^[a-f0-9]{32}$/i.test(live.accountId)) throw new ProductionError("ID da conta não confirmado.");
  if (!Array.isArray(live.bindings)) throw new ProductionError("Bindings de produção não confirmados.");
  const config = structuredClone(base);
  config.account_id = live.accountId;
  config.keep_vars = true;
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

async function main() {
  const flags = process.argv.slice(2);
  if (flags.some((flag) => flag !== "--check")) throw new ProductionError("Opção de publicação não reconhecida.");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const parsed = ts.parseConfigFileTextToJson("wrangler.jsonc", await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  if (parsed.error) throw new ProductionError("wrangler.jsonc inválido. Publicação interrompida.");
  const auth = credentials({ ...process.env, CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID || parsed.config.account_id });
  const live = await inspectProduction(auth);
  const config = productionConfig(parsed.config, live);
  console.log(`Destino confirmado: ${TARGET.origin}. D1 DB e demais bindings serão preservados.`);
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
    if (bindingSnapshot(current.bindings) !== bindingSnapshot(live.bindings)) throw new ProductionError("Os bindings foram alterados durante os testes. Publicação interrompida; confira a configuração atual.");
    run(["deploy"]);
    const published = await inspectProduction(auth);
    if (bindingSnapshot(published.bindings) !== bindingSnapshot(live.bindings)) throw new ProductionError("A publicação terminou, mas os bindings precisam de conferência. Não execute outra publicação.");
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
