import { defaultApprovers, isIsoDate, materialCode, text } from '../lib/scrap-form';
import type { PortalDatabase } from './database';
import { createScrapDraftFromQa } from './scrap-forms';

const MAX_BYTES = 4096;
const MAX_CLOCK_DRIFT = 5 * 60_000;
// Chave pública do BYD QA. A privada fica no secret do Worker de origem.
const QA_PUBLIC_KEY = '98c276582d5fd37b66846df50a32d29ea8d976a4e269b674bbed32496c21bbe4';
const encoder = new TextEncoder();
const fromHex = (value: string) => Uint8Array.from(value.match(/../g)!, hex => Number.parseInt(hex, 16));
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function bodyText(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      size += value.length;
      if (size > MAX_BYTES) return '';
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function qaScrapFormRoute(req: Request, publicKey: string | undefined, database: () => Promise<PortalDatabase>) {
  if (req.method !== 'POST') return reply({ error: 'Método não permitido.' }, 405);
  const keyHex = publicKey ?? QA_PUBLIC_KEY;
  if (!/^[0-9a-f]{64}$/.test(keyHex)) return reply({ error: 'Integração indisponível.' }, 503);
  const timestamp = req.headers.get('X-QA-Timestamp') || '';
  const signature = req.headers.get('X-QA-Signature') || '';
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > MAX_CLOCK_DRIFT || !/^[0-9a-f]{128}$/.test(signature)) {
    return reply({ error: 'Credencial de integração inválida.' }, 403);
  }
  if (req.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return reply({ error: 'Formato inválido.' }, 415);
  if (Number(req.headers.get('Content-Length')) > MAX_BYTES) return reply({ error: 'Avaria acima do limite de envio.' }, 413);
  const body = await bodyText(req).catch(() => '');
  if (!body) return reply({ error: 'Envio vazio ou acima do limite.' }, 400);
  const key = await crypto.subtle.importKey('raw', fromHex(keyHex), 'Ed25519', false, ['verify']);
  if (!await crypto.subtle.verify('Ed25519', key, fromHex(signature), encoder.encode(`${timestamp}\n${body}`))) {
    return reply({ error: 'Credencial de integração inválida.' }, 403);
  }

  let avaria;
  try { avaria = JSON.parse(body); } catch { return reply({ error: 'Formato inválido.' }, 400); }
  const { id, ra, data, material, descricao, quantidade, classe, defeito, projeto, situacao } = avaria || {};
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof ra !== 'string' || !/^RA-\d{4,5}-\d{4}$/.test(ra)
    || !isIsoDate(data) || typeof material !== 'string' || !materialCode(material) || materialCode(material).length > 40
    || typeof quantidade !== 'number' || !Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 100_000
    || situacao !== 'scrap' || (classe !== 'A' && classe !== 'B')) {
    return reply({ error: 'O rascunho exige um RA de classe A ou B com scrap confirmado.' }, 400);
  }

  const projectName = text(projeto, 200);
  const draft = {
    formDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(),
    items: [{ date: data, material, name: text(descricao, 120), quantity: quantidade, classification: classe, defect: text(defeito, 300) }],
    approvers: defaultApprovers(),
    notes: `Relatório de avaria ${ra}${projectName ? ` · Projeto ${projectName}` : ''}`,
  };
  return reply(await createScrapDraftFromQa(await database(), draft, { id, ra }));
}
