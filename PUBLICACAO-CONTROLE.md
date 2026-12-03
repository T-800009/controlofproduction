# Publicação do Controle de Produção

Destino: https://controlofproduction.wesleyoriginal31.workers.dev

Repositório: https://github.com/T-800009/Controle-de-produ-o-Wesley

O Worker de produção é **controlofproduction**, na conta cujo subdomínio é
**wesleyoriginal31.workers.dev**. O Worker `controle-de-produ-o-wesley`, da conta
`ribero731.workers.dev`, é outro destino e não deve receber esta publicação.

## Integração GitHub → Cloudflare

O Worker está conectado a `T-800009/Controle-de-produ-o-Wesley`, branch `main`.
A publicação automática usa **Workers Builds**, com o token já configurado no
Cloudflare. Não exige copiar esse token para secrets do GitHub.

Configure no Worker, em Settings → Builds:

- Build command: `pnpm run verify:publish`
- Deploy command: `node scripts/cloudflare-production.mjs`
- Root directory: `/`
- Production branch: `main`

O GitHub Actions valida os pull requests e os pushes. O Cloudflare repete os
mesmos testes antes de publicar, usando um único fluxo de deploy. Credenciais
ou bindings inválidos interrompem a publicação; testes verdes no GitHub não
substituem o resultado do build e deploy no Cloudflare.

A conta `4a9063dfbea31ba193e5bfe3f7b5daa4` e o D1
`1b4d3bd2-d4c9-453b-9783-37f316a65261` foram conferidos no painel de produção em
04/11/2026 e estão fixados em `wrangler.jsonc`.

## Verificação e publicação

Para publicação manual fora do Workers Builds, disponibilize seu token em
`CLOUDFLARE_API_TOKEN`. O ID da conta vem do arquivo conferido; um ID passado
pelo ambiente também é validado. Não coloque credenciais no código.

```sh
pnpm install --frozen-lockfile
pnpm run deploy:preflight
pnpm run deploy
```

O preflight usa apenas leituras da API do Cloudflare. Ele confirma o subdomínio,
consulta o Worker existente e copia para a configuração temporária o **ID do D1
já ligado ao binding DB**. O deploy desativa o provisionamento automático e não
cria bancos, executa SQL, migra dados, regrava PDFs ou altera suas assinaturas.

Bindings R2, KV e serviços existentes também são preservados. Secrets ficam no
Cloudflare; variáveis remotas prevalecem sobre valores locais. Um binding não
reconhecido interrompe o deploy para evitar sua remoção. Os bindings são lidos
novamente antes e depois da publicação para detectar alterações concorrentes.

A configuração temporária é ignorada pelo Git e removida ao final. Não execute
`wrangler deploy --config wrangler.jsonc` diretamente. Se a publicação estiver
configurada pelo Workers Builds, use `pnpm run deploy` como comando de deploy
somente no Worker e na conta de produção já confirmados.

Após publicar, confira a versão **MB51-116**, abra um PDF atual de SCRAP e outro
de CC, e confira o histórico e as assinaturas. O retorno de PDF assinado deve
ser testado com arquivo de teste em ambiente separado; não salve assinaturas
fictícias em formulários reais.
