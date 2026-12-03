/** Registro de conferência manual. Não executa movimentações nem confirma o SAP. */
export type ReturnData = {
 material: string; unit: string; target: number; physical: number | null; systemic: number | null;
 responsible: string; receivedBy: string; document: string; physicalDate: string; systemicDate: string;
 physicalConfirmed: boolean; systemicConfirmed: boolean; project: string; op: string; note: string;
};
export type ReturnRecord = ReturnData & { version: string; updatedAt: string; updatedBy: string; history: Array<{ at: string; by: string; data: ReturnData }> };
export const returnKey = (material: string, unit: string) => JSON.stringify([material.trim().toUpperCase(), unit.trim().toUpperCase()]);
const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
export function validateReturn(input: unknown): ReturnData {
 const v = input as ReturnData;
 if (!v || typeof v.material !== 'string' || typeof v.unit !== 'string' || !/^[A-Z0-9][A-Z0-9._/-]{0,79}$/i.test(v.material || '') || !/^[A-Z0-9]{1,8}$/i.test(v.unit || '')) throw Error('Informe material e unidade válidos.');
 if (typeof v.target !== 'number' || !Number.isFinite(v.target) || v.target <= 0 || v.target > 1e12) throw Error('A quantidade prevista deve ser maior que zero.');
 for (const n of [v.physical, v.systemic]) if (n !== null && (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e12)) throw Error('Informe quantidades válidas ou deixe o campo vazio quando não conferido.');
 const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
 if ((v.physicalDate && !validDate(v.physicalDate)) || (v.systemicDate && !validDate(v.systemicDate))) throw Error('Informe datas válidas.');
 const data: ReturnData = { material: v.material.trim().toUpperCase(), unit: v.unit.trim().toUpperCase(), target: v.target, physical: v.physical, systemic: v.systemic, responsible: text(v.responsible,120), receivedBy: text(v.receivedBy,120), document: text(v.document,120), physicalDate: v.physicalDate || '', systemicDate: v.systemicDate || '', physicalConfirmed: v.physicalConfirmed === true, systemicConfirmed: v.systemicConfirmed === true, project: text(v.project,200), op: text(v.op,80), note: text(v.note,2000) };
 if (!data.responsible) throw Error('Informe o responsável do Warehouse pela tratativa.');
 if (data.physicalConfirmed && (data.physical === null || !data.physicalDate || !data.receivedBy)) throw Error('Para confirmar o físico, informe quantidade, data e quem recebeu.');
 if (data.systemicConfirmed && (data.systemic === null || !data.systemicDate || !data.document)) throw Error('Para confirmar o sistêmico, informe quantidade, data e documento da movimentação.');
 return data;
}
export type ReturnState = 'pending' | 'physical' | 'systemic' | 'divergence' | 'complete';
export const RETURN_LABELS: Record<ReturnState,string> = { pending:'Aguardando Warehouse', physical:'Pendente físico', systemic:'Pendente sistêmico', divergence:'Divergência em apuração', complete:'Conferência concluída' };
export function returnState(data?: ReturnData | null): ReturnState {
 if (!data) return 'pending';
 const equal = (a:number,b:number) => Math.abs(a-b) <= 1e-6;
 if ((data.physical !== null && !equal(data.physical,data.target)) || (data.systemic !== null && !equal(data.systemic,data.target))) return 'divergence';
 if (data.physicalConfirmed && data.systemicConfirmed && data.physical !== null && data.systemic !== null && data.document && data.receivedBy && data.physicalDate && data.systemicDate) return 'complete';
 if (data.physicalConfirmed) return 'systemic';
 if (data.systemicConfirmed) return 'physical';
 return 'pending';
}
export function returnNotice(project: string, op: string, rows: Array<{ material:string; unit:string; target:number; record?:ReturnRecord }>) {
 const fmt = (n:number) => n.toLocaleString('pt-BR',{maximumFractionDigits:3});
 return `Assunto: Recolhimento e regularização física e sistêmica — ${project}${op && op !== 'all' ? ` / OP ${op}` : ''}\n\nPrezados, bom dia.\n\nSolicito ao Warehouse a conferência e o recolhimento dos saldos excedentes abaixo, identificados no recorte ${project}${op && op !== 'all' ? `, OP ${op}` : ''}, com o retorno físico ao depósito 2000 e as respectivas movimentações no sistema.\n\n${rows.map(r=>`• ${r.material} — ${fmt(r.target)} ${r.unit} previstos para devolução; situação: ${r.record && Math.abs(r.record.target-r.target)>1e-6 ? 'Revalidar saldo atualizado' : RETURN_LABELS[returnState(r.record)]}.`).join('\n')}\n\nAs quantidades representam o excedente global do 7000 após a reserva dos projetos considerados. O vínculo do PN à BOM/OP não comprova a origem do saldo; a devolução deve ser validada por conferência e documentos.\n\nSolicito informar responsável, prazo de conclusão, quantidades recebidas fisicamente e movimentadas no sistema e os respectivos comprovantes. A tratativa somente deverá ser encerrada após a conciliação das duas etapas.\n\nEventuais diferenças deverão permanecer identificadas e em apuração com o Warehouse, sem aceite automático ou atribuição de responsabilidade ao PCP. Não assumirei divergências sem conferência conjunta e comprovação das movimentações.\n\nAtenciosamente,\nWesley Ribeiro`;
}
