/** Destinatários do e-mail automático: "a@x; b@y" → lista limpa, sem repetição. */
export const MAX_RECIPIENTS=20;
const ADDRESS=/^[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}$/;
export function parseRecipients(value:unknown):string[]{
  const parts=(Array.isArray(value)?value:String(value??'').split(/[\s,;]+/)).map(part=>String(part).trim().toLowerCase()).filter(Boolean);
  const wrong=parts.find(part=>!ADDRESS.test(part));
  if(wrong)throw Error(`E-mail inválido: ${wrong.slice(0,80)}`);
  return [...new Set(parts)];
}
/** Endereços fora do domínio da empresa: o site pede confirmação antes de salvar. */
export const externalRecipients=(list:readonly string[])=>list.filter(address=>!/@(?:[a-z0-9-]+\.)*byd\.com$/.test(address));
