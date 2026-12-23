import {productionDepot} from './production-depots.ts';
import type { Row } from "./materials.ts";
import { progressLabel, summarizeOpProgress, type OpProgress } from "./op-progress.ts";
import type { OpStatuses } from "./op-status.ts";
import type { WarehouseItem } from "./warehouse.ts";
import type { ScrapOrders } from "./scrap-orders.ts";

export type EmailKpi = { label: string; value: string; criterion: string };
export type KpiSource = { name: string; source?: string; updatedAt?: string };
export type GraficoKpiInput = {
  bom?:{name:string;model?:string};
  summary: OpProgress[];
  statuses: OpStatuses;
  items: WarehouseItem[];
  consumption: boolean;
  warehouseReady: boolean;
  /** Linhas consolidadas da mesma BOM. Preservam a diferença SAP mesmo com item OK. */
  rows?: Row[];
  /** SCRAP das mesmas OPs (lib/scrap-orders.ts). */
  scrap?: ScrapOrders;
};

const count = (value: number) => value.toLocaleString("pt-BR");
const ratio = (done: number, total: number, review = 0) =>
  !total ? "— (sem base)" : progressLabel({ total, done, pending: total - done - review, review, percent: null }) + " (" + count(done) + " de " + count(total) + ")";
const totals = (summary: OpProgress[]) => summary.reduce(
  (sum, op) => ({ total: sum.total + op.total, done: sum.done + op.done, review: sum.review + op.review }),
  { total: 0, done: 0, review: 0 },
);

/** Conta combinações material + OP + unidade; nunca soma PC com KG nem faz média de percentuais. */
export function graficoKpis(input: GraficoKpiInput): EmailKpi[] {
  const { summary, statuses } = input;
  const depot=input.bom?productionDepot(input.bom):(input.items.some(item=>item.stockDepot==='7001')?'7001':'7000');
  const complete = summary.filter((op) => statuses[op.op]?.status === "complete").length;
  const waiting = summary.filter((op) => statuses[op.op]?.status === "waiting").length;
  const metrics: EmailKpi[] = [
    { label: "OPs concluídas", value: ratio(complete, summary.length), criterion: "OPs marcadas como concluídas ÷ OPs deste e-mail × 100. Status informado pela equipe." },
    { label: "OPs aguardando Warehouse", value: ratio(waiting, summary.length), criterion: "OPs marcadas como aguardando Warehouse ÷ OPs deste e-mail × 100." },
  ];
  if (input.consumption) {
    const portal = totals(summary);
    metrics.push({
      label: "Atendimento no portal",
      value: ratio(portal.done, portal.total, portal.review),
      criterion: "Combinações material + OP + unidade atendidas ÷ total × 100. Inclui MB51/SCRAP e marcações OK, inclusive por OP concluída. Conta também materiais sem classe A/B/C.",
    });
    if (input.rows) {
      const ops = new Set(summary.map((op) => op.op));
      const rows = input.rows.filter((row) => ops.has(String(row.op ?? "").trim()));
      const system = totals(summarizeOpProgress(rows.map((row) => ({ ...row, okMark: false })), [...ops]));
      metrics.push({
        label: "Atendimento BOM × MB51/SCRAP",
        value: ratio(system.done, system.total, system.review),
        criterion: "Combinações com quantidade integralmente atendida na conciliação BOM × MB51/SCRAP ÷ total × 100. Desconsidera marcações OK e saldos de estoque.",
      });
      const manual = rows.filter((row) => row.required !== 0 && row.okMark === "manual").length;
      const byOp = rows.filter((row) => row.required !== 0 && row.okMark === "op").length;
      metrics.push(
        { label: "Itens OK por marcação", value: count(manual) + " por item · " + count(byOp) + " por OP concluída", criterion: "Marcações operacionais apresentadas separadamente; não criam consumo nem lançamentos no SAP." },
        { label: "Conciliação a conferir", value: count(system.review), criterion: "Combinações sem quantidade confiável. Permanecem no total e não contam como atendimento sistêmico confirmado." },
      );
    }
  }
  if (input.consumption && input.scrap) {
    const { items } = input.scrap;
    const open = items.filter((item) => ["review", "not-posted", "different", "no-form"].includes(item.state)).length;
    metrics.push({
      label: "SCRAP nas OPs",
      value: items.length ? `${count(items.length)} ${items.length === 1 ? "caso" : "casos"} · ${open ? `${count(open)} a conciliar` : "nenhum a conciliar"}` : "nenhum",
      criterion: "Saída do depósito 1500 na MB51 (261 − 262), SCRAP FORM do portal e consumo acima da BOM, cruzados por material + OP. Já faz parte do consumo da OP; não é somado de novo.",
    });
  }
  if (input.consumption && input.warehouseReady) {
    const covered = input.items.filter((item) => item.request === 0).length;
    const unknown = input.items.filter((item) => item.request === null || item.state === "review").length;
    metrics.push(
      { label: `Cobertura integral no ${depot}`, value: ratio(covered, input.items.length, input.items.filter((item) => item.request === null).length), criterion: `Grupos material + unidade cuja demanda é integralmente coberta no ${depot} ÷ grupos com demanda nas OPs aguardando Warehouse × 100. Cada saldo entra uma vez.` },
      { label: "Materiais com saldo para envio", value: count(input.items.filter((item) => item.transfer !== null && item.transfer > 0).length), criterion: `Grupos material + unidade com quantidade transferível do 2000 para o ${depot}. Pode haver reposição adicional do mesmo material.` },
      { label: "Materiais para reposição", value: count(input.items.filter((item) => item.state === "short").length), criterion: `Grupos material + unidade cuja necessidade supera o saldo disponível no 2000, depois de usar o ${depot}.` },
      { label: "Saldos a conferir", value: count(unknown), criterion: `Grupos com saldo ${depot} ou 2000 desconhecido/conflitante. Leitura ausente não equivale a saldo zero.` },
    );
  }
  return metrics;
}

export const KPI_METHOD = "Percentuais por contagem de combinações consolidadas, sem somar unidades diferentes nem tirar média dos percentuais das OPs. Consumo = 261 líquido de 262, com o SCRAP do 1500 já incluído na OP, sem somar duas vezes. Diferença SAP não comprova falta física. Para solicitar: usar primeiro o depósito da fábrica (BC12: 7000; BC22: 7001); depois, o 2000. OP concluída, item OK e KIT ficam fora dos pedidos. Base vazia ou inteiramente desconhecida aparece como —.";

