// BOM × VIN: vínculo explícito e situação física do chassi (dados fictícios).
import test from "node:test";
import assert from "node:assert/strict";
import { bomVinReport, bomVinSheet, VIN_LINK_HELP, vinControlRows, vinLinkBasis, vinDate, vinModel, vinPortalStatus, vinSituation, VIN_COLUMNS } from "../lib/bom-vin.ts";
import { lotForBom, pairOps, type ChassisRow } from "../lib/chassis.ts";
import { productionDate } from "../lib/chassis-dates.ts";
import { makeTranslator } from "../lib/i18n.ts";
import { EN } from "../lib/i18n/index.ts";

const chassis = (seq: number, lot: string, entry: string, exit: string, line = "1"): ChassisRow => ({ seq, vin: `TESTE${String(seq).padStart(10, "0")}`, model: "BC22LE", lot, line, entry, exit });
// Lote DWB1363 fora de ordem na planilha.
const control: ChassisRow[] = [
  chassis(3, "DWB1363", "2026-10-07T04:30", "2026-10-08"),
  chassis(1, "DWB1363", "2026-10-06T15:30", "2026-10-07"),
  chassis(2, "DWB1363", "2026-10-06T22:30", "2026-10-07"),
  chassis(4, "DWB1363", "2026-10-09T00:30", ""),
  chassis(5, "DWB1363", "", "", "2"),
  chassis(6, "DWB1400", "2026-10-01T08:00", "2026-10-02"),
];
const ops = ["19000003210", "19000003057", "19000003078"];
const cooisOrder = (op: string, model = "BC22S02") => ({ Ordem: op, "Texto breve material": `CHASSIS ELECTRIC BUS ${model}` });
const bySeq: Record<number, string> = { 1: "19000003057", 2: "19000003078", 3: "19000003210", 4: "19000003300", 5: "19000003301" };
const withOps = control.map((row) => ({ ...row, sapOp: bySeq[row.seq] }));

const datedOrder = (op: string, date: string, model = "BC22S02") => ({ ...cooisOrder(op, model), "Base do início": date, "Data de conclusão base": date, "Quantidade da ordem": 1 });
const at = (seq: number, date: string, model = "BC22LE", lot = "DWB1363", entry = "2026-11-01T10:00"): ChassisRow => ({ seq, vin: `TESTE00000000${seq}`, model, lot, line: "1", entry, exit: date });

test("a data da OP define o VIN, mesmo quando a ordem numérica é diferente", () => {
  const ops = ["19000003230", "19000003231", "19000003232", "19000003234"];
  const rows = [at(1139,"2026-11-05"),at(1137,"2026-11-04"),at(1136,"2026-11-04"),at(1138,"2026-11-05")];
  const coois = [datedOrder(ops[0],"2026-11-04"),datedOrder(ops[1],"2026-11-03"),datedOrder(ops[2],"2026-11-04"),datedOrder(ops[3],"2026-11-05")];
  const report = bomVinReport({name:"BC22S02",revision:"1363",ops},rows,coois);
  assert.equal(report.paired,2); assert.equal(report.dateBased,true);
  assert.deepEqual(report.rows.filter(row=>row.op).map(row=>[row.op,row.chassis?.seq]),[[ops[0],1136],[ops[1],undefined],[ops[2],1137],[ops[3],undefined]]);
  assert.deepEqual(vinControlRows(report.rows).filter(row=>row.chassis).map(row=>[row.chassis?.seq,row.op]),[[1136,ops[0]],[1137,ops[2]],[1138,null],[1139,null]]);
  assert.equal(vinLinkBasis(report.rows[1]),"");
  assert.equal(vinLinkBasis(report.rows[0]),"Mesma data de conclusão");
});

test("BOM 1363 não usa sequência fixa para substituir datas conflitantes ou ausentes", () => {
  const ops = ["19000003230", "19000003231", "19000003233", "19000003648", "19000003649"];
  const rows = [
    { ...at(1136, "2026-11-04"), line: "2" },
    { ...at(1137, "2026-11-04"), line: "2" },
    { ...at(1148, "2026-11-12"), line: "2" },
    { ...at(1149, "", "BC22LE", "DWB1363", ""), line: "2" },
    at(1139, "2026-11-05"),
  ];
  const order = (op: string, date: string, version = 1363) => ({ ...datedOrder(op, date), "Versão de produção": version });
  const coois = [order(ops[1], "2026-11-03"), order(ops[0], "2026-11-04"), order(ops[0], "2026-11-05"), order(ops[2], "2026-11-05"), order(ops[3], "2026-11-04", 1339), order(ops[4], "2026-11-04")];
  const report = bomVinReport({ name: "BC22S02", revision: "1363", ops }, rows, coois);
  assert.deepEqual(report.rows.filter(row => row.op).map(row => row.chassis?.seq), [undefined, undefined, 1139, undefined, undefined]);
  assert.equal(report.rows[0].review, "date-conflict");
  assert.equal(report.rows[3].review, "bom-version");
  assert.equal(report.rows[4].state, "missing");
  assert.equal(report.factoryLine, "");
});

test("BOM 1587 não usa blocos fixos quando as datas não coincidem", () => {
  const ops = ["19000004058", "19000004059", "19000004060", "19000004181"];
  const rows = [at(1235, "2026-11-17", "BC12LE", "DWB1587"), at(1236, "2026-11-18", "BC12LE", "DWB1301"), at(1261, "2026-11-17", "BC12LE", "DWB1587"), at(1262, "2026-11-17", "BC12LE", "DWB1587")];
  const coois = ops.map(op => ({ ...datedOrder(op, "2026-11-18", "BC12S01"), "Versão de produção": "1587" }));
  const report = bomVinReport({ name: "BC12S01", revision: "1587", ops }, rows, coois);
  assert.deepEqual(report.rows.filter(row => row.op).map(row => row.chassis?.seq), [undefined, undefined, undefined, undefined]);
  assert.equal(report.chassisWithoutOp, 3);
  const shifted = bomVinReport({ name: "BC12S01", revision: "1587", ops }, rows.filter(row => row.seq !== 1261), coois);
  assert.deepEqual(shifted.rows.filter(row => row.op).map(row => row.chassis?.seq), [undefined, undefined, undefined, undefined]);
  assert.equal(shifted.chassisWithoutOp, 2);
});

test("BC12 mantém os seis vínculos históricos e os treze chassis avulsos em linhas separadas", () => {
  const oldOps=Array.from({length:6},(_,i)=>String(19000003601+i));
  const nextOps=Array.from({length:15},(_,i)=>String(19000004031+i));
  const ops=[...oldOps,...nextOps];
  const oldRows=oldOps.map((_,i)=>at(1202+i,i<3?"2026-10-29":"2026-10-30","BC12LE","DWB1447","2026-10-27T10:00"));
  const rows=Array.from({length:13},(_,i)=>at(1208+i,i<1?"2026-11-09":i<4?"2026-11-10":i<8?"2026-11-11":"","BC12LE","DWB1587",i<8?"2026-11-06T10:00":"2026-11-11T10:00"));
  const coois=[...oldOps.map((op,i)=>datedOrder(op,i<3?"2026-10-29":"2026-10-30","BC12S01")),...nextOps.map((op,i)=>datedOrder(op,i<3?"2026-11-09":i<6?"2026-11-11":i<9?"2026-11-12":i<12?"2026-11-13":"2026-11-16","BC12S01"))];
  const report=bomVinReport({name:"BC12S02",revision:"1587",ops},[...oldRows,...rows].reverse(),coois);
  assert.equal(report.paired,6); assert.equal(report.chassis,13); assert.equal(report.opsWithoutChassis,15); assert.equal(report.chassisWithoutOp,13);
  assert.deepEqual(report.rows.filter(row=>row.op && row.chassis).map(row=>row.chassis?.seq),Array.from({length:6},(_,i)=>1202+i));
  assert.deepEqual(report.rows.filter(row=>!row.op).map(row=>row.chassis?.seq),rows.map(row=>row.seq));
  assert.equal(report.rows[0].lotMismatch,true); assert.equal(report.rows[6].lotMismatch,false);
  assert.equal(report.rows[18].linkBasis,undefined); assert.equal(report.rows[18].chassis,null);
  const sheet=bomVinSheet(report,{bomLabel:"BC12",control:"Riese.xlsx"});
  const order = (op: string) => sheet.find(row=>row[VIN_COLUMNS.indexOf("OP SAP")]===op);
  assert.equal(order(oldOps[0])?.[VIN_COLUMNS.indexOf("Ordem de produção")],"DWB1447");
  assert.equal(order(nextOps[0])?.[VIN_COLUMNS.indexOf("Data de conclusão da OP")],"09/11/2026");
  assert.equal(order(nextOps[12])?.[VIN_COLUMNS.indexOf("Critério do vínculo")],"");
});

test("sem data não aplica blocos fixos; dados conflitantes e modelos diferentes continuam sem par", () => {
  const ops=["19000004031","19000004032"];
  const bom={name:"BC12S01",revision:"1587",ops};
  const rows=[at(1208,"2026-11-09","BC12LE","DWB1587"),at(1209,"2026-11-10","BC12LE","DWB1587")];
  assert.equal(bomVinReport(bom,rows,ops.map(op=>cooisOrder(op,"BC12S01"))).paired,0);
  const coois=[datedOrder(ops[0],"2026-11-09","BC12S01"),datedOrder(ops[0],"2026-11-10","BC12S01"),datedOrder(ops[1],"2026-11-10","BC22S02")];
  const report=bomVinReport(bom,rows,coois);
  assert.equal(report.paired,0); assert.equal(report.rows[0].review,"date-conflict");
  assert.equal(bomVinReport(bom,rows.map(row=>({...row,model:"BC12S02"})),ops.map(op=>datedOrder(op,"2026-11-09","BC12S01"))).paired,0);
});

test("datas civis aceitam Excel, Google, ISO e PT sem mudar o dia por fuso", () => {
  for(const value of [46335,"46335","09/11/2026","2026-11-09T00:00:00-03:00","Date(2026,10,9)",new Date("2026-11-09T03:00:00Z")]) assert.equal(productionDate(value),"2026-11-09");
  for(const value of ["31/02/2026","Date(2026,13,1)","n/a",null,0]) assert.equal(productionDate(value),"");
});

test("OP SAP explícita prevalece sobre o pareamento por data e não repete o VIN", () => {
  const ops=["19000009001","19000009002"],bom={name:"BC22S02",revision:"1363",ops};
  const rows=[{...at(1136,"2026-11-04"),sapOp:ops[1]}];
  const report=bomVinReport(bom,rows,ops.map(op=>datedOrder(op,"2026-11-04")));
  assert.equal(report.paired,1); assert.equal(report.rows[1].chassis?.seq,1136); assert.equal(report.rows[1].linkBasis,"explicit");
  const conflict=bomVinReport(bom,rows,ops.map(op=>datedOrder(op,"2026-11-05")));assert.equal(conflict.paired,0);assert.equal(conflict.rows[1].review,"date-conflict");
  assert.equal(bomVinReport(bom,[{...rows[0],sapOp:undefined},{...rows[0],sapOp:undefined}],ops.map(op=>datedOrder(op,"2026-11-04"))).paired,0);
});

test("critérios por data e sequência têm traduções sem perder as evidências", () => {
  const translate=makeTranslator(EN);
  assert.ok(translate(VIN_LINK_HELP));
  assert.equal(translate("Mesma data de conclusão"),"Same completion date");
  assert.equal(translate("Sequência após a última saída"),"Sequence after the last completed chassis");
});

test("OP SAP explícita vincula o VIN mesmo quando chassis mais antigos já saíram", () => {
  const mapped = withOps.map((row) => row.seq === 1 ? { ...row, sapOp: undefined } : row.seq === 4 ? { ...row, sapOp: bySeq[1] } : row);
  const report = bomVinReport({ name: "BC22S02", revision: "BOM 1363", ops }, mapped, ops.map((op) => cooisOrder(op)));
  assert.equal(report.lot, "DWB1363");
  assert.equal(report.number, 1363);
  assert.deepEqual(
    report.rows.map((row) => [row.position, row.op, row.chassis?.seq ?? null, row.state]),
    [
      [1, "19000003057", 4, "line"],
      [2, "19000003078", 2, "out"],
      [3, "19000003210", 3, "out"],
      [4, null, 1, "out"],
      [5, null, 5, "waiting"],
    ],
  );
  assert.deepEqual(
    { ops: report.ops, chassis: report.chassis, paired: report.paired, out: report.out, line: report.line, waiting: report.waiting, opsWithoutChassis: report.opsWithoutChassis, chassisWithoutOp: report.chassisWithoutOp },
    { ops: 3, chassis: 5, paired: 3, out: 3, line: 1, waiting: 1, opsWithoutChassis: 0, chassisWithoutOp: 2 },
  );
  // A mesma ligação do e-mail do GRÁFICO (lib/chassis.ts).
  const email = pairOps(ops, lotForBom(mapped, { name: "BC22S02", revision: "BOM 1363" }).chassis);
  for (const row of report.rows) if (row.op) assert.equal(row.chassis?.vin, email.get(row.op)?.vin);
});

test("controle antigo mostra a situação dos chassis separadamente, mesmo quando o total coincide", () => {
  const bom = { name: "BC22S02", revision: "BOM 1363", ops };
  for (const snapshot of [control, control.slice(0, 3)]) {
    const report = bomVinReport(bom, snapshot, ops.map((op) => cooisOrder(op)));
    assert.equal(report.paired, 0);
    assert.equal(report.opsWithoutChassis, 3);
    assert.equal(report.out, 3);
    assert.equal(report.line, snapshot.length === control.length ? 1 : 0);
    assert.ok(report.rows.filter((row) => row.op).every((row) => row.chassis === null && vinSituation(row) === "Vínculo OP × VIN a confirmar"));
    assert.ok(report.rows.filter((row) => row.chassis).every((row) => row.op === null));
    const sheet = bomVinSheet(report, { bomLabel: "BC22S02", control: "Controle_teste.xlsx" });
    const pending = sheet.find((row) => row[VIN_COLUMNS.indexOf("OP SAP")] === ops[0]);
    assert.deepEqual(pending?.slice(5, 10), ["", "", "", ops[0], "Vínculo OP × VIN a confirmar"]);
  }
});

test("ordens sem vínculo explícito aguardam confirmação mesmo com outros chassis do lote", () => {
  const many = [...ops, "19000003300", "19000003301", "19000003302", "19000003303"];
  const report = bomVinReport({ name: "BC22S02", revision: "BOM 1363", ops: many }, withOps, many.map((op) => cooisOrder(op)));
  assert.equal(report.paired, 5);
  assert.equal(report.line, 1);
  assert.equal(report.waiting, 1);
  assert.equal(report.opsWithoutChassis, 2);
  assert.equal(report.chassisWithoutOp, 0);
  assert.deepEqual(report.rows.slice(-2).map((row) => [row.op, row.chassis, row.state]), [["19000003302", null, "missing"], ["19000003303", null, "missing"]]);
});

test("situação, datas e status no portal em cada linha", () => {
  const orders = [...ops, "19000003300", "19000003301", "19000003302"];
  const report = bomVinReport({ name: "BC22S02", revision: "BOM 1363", ops: orders }, withOps, orders.map((op) => cooisOrder(op)));
  assert.equal(vinDate("2026-10-06T15:30"), "06/10/2026 15:30");
  assert.equal(vinDate("2026-10-07"), "07/10/2026");
  assert.equal(vinDate(""), "");
  assert.deepEqual(report.rows.map(vinSituation), ["Saiu da linha em 07/10/2026", "Saiu da linha em 07/10/2026", "Saiu da linha em 08/10/2026", "Na linha desde 09/10/2026 00:30", "Ainda não entrou na linha", "Vínculo OP × VIN a confirmar"]);
  const statuses = { "19000003057": { status: "complete" as const, updatedAt: "" }, "19000003078": { status: "waiting" as const, updatedAt: "" } };
  assert.deepEqual(report.rows.slice(0, 3).map((row) => vinPortalStatus(row, statuses)), ["Concluída", "Aguardando Warehouse", "Não iniciada"]);
  const extra = bomVinReport({ name: "BC22S02", revision: "BOM 1363", ops: ops.slice(0, 1) }, withOps, [cooisOrder(ops[0])]).rows[1];
  assert.equal(vinPortalStatus(extra, statuses), "Chassi sem OP nesta BOM");
});

test("planilha OP × VIN: cabeçalho com a regra e uma linha por OP e por chassi que sobrou", () => {
  const report = bomVinReport({ name: "BC22S02", revision: "BOM 1363", ops }, withOps.map(row => row.seq === 1 ? { ...row, exitAt: "2026-10-08T00:30" } : row), ops.map((op) => cooisOrder(op)));
  const sheet = bomVinSheet(report, { bomLabel: "BC22S02 · BOM 1363", control: "Controle_teste.xlsx · importado em 20/10/2026", generatedAt: new Date("2026-10-20T12:00:00Z") });
  const header = sheet.findIndex((row) => row[0] === VIN_COLUMNS[0]);
  assert.deepEqual(sheet[header], VIN_COLUMNS);
  assert.equal(sheet.length - header - 1, report.rows.length);
  assert.deepEqual(sheet[header + 1].slice(0, 9), [1, "TESTE0000000001", "BC22LE", "DWB1363", "1", "06/10/2026 15:30", "08/10/2026 00:30", "07/10/2026", "19000003057"]);
  assert.deepEqual(sheet.at(-1)!.slice(0, 3), [5, "TESTE0000000005", "BC22LE"]);
  assert.match(JSON.stringify(sheet), /OP SAP registrada/);
});

test("BOM sem número de lote ou lote que o controle não tem", () => {
  assert.equal(bomVinReport({ name: "BOM de teste", revision: "Teste", ops }, control, []).lot, "");
  const missing = bomVinReport({ name: "BC12", revision: "1447", ops }, control, []);
  assert.equal(missing.number, 1447);
  assert.equal(missing.lot, "");
  assert.equal(missing.chassis, 0);
});

test("ordem BC10S01 no lote BC22 fica para conferir e as demais conservam o vínculo explícito", () => {
  const ops = ["19000090357", "19000090415", "19000090416"];
  const mapped = control.map((row) => ({ ...row, sapOp: row.seq === 4 ? ops[2] : row.seq <= 2 ? ops[row.seq - 1] : undefined }));
  const report = bomVinReport({ name: "BC22S02", revision: "1363", ops }, mapped, [
    cooisOrder("00019000090357.0"),
    cooisOrder("19000090415", "BC10S01"),
    cooisOrder("19000090416"),
  ]);
  assert.deepEqual(report.rows.slice(0, 3).map((row) => [row.op, vinModel(row), row.chassis?.seq, row.review]), [
    ["19000090357", "BC22S02", 1, undefined],
    ["19000090415", "BC10S01", undefined, "bom-model"],
    ["19000090416", "BC22S02", 4, undefined],
  ]);
  assert.equal(report.paired, 2);
  assert.equal(report.opsToReview, 1);
  assert.equal(report.chassisWithoutOp, 3);
  const sheet = bomVinSheet(report, { bomLabel: "BC22S02", control: "Controle_teste.xlsx" });
  assert.deepEqual(sheet.find((row) => row[VIN_COLUMNS.indexOf("OP SAP")] === "19000090415")?.slice(0, 3), ["", "—", "BC10S01"]);
});

test("OP parcial, conflito na COOIS e variantes concretas diferentes ficam sem VIN", () => {
  const ops = ["19000090357", "19000090415", "19000090416"];
  const chassis = [{ ...control[1], model: "BC22S01", sapOp: ops[0] }, control[2], control[0]];
  const report = bomVinReport({ name: "BC22S02", revision: "1363", ops }, chassis, [
    cooisOrder(ops[0]),
    cooisOrder("0415"),
    cooisOrder(ops[2]), cooisOrder(ops[2], "BC10S01"), cooisOrder(ops[2]),
  ]);
  assert.deepEqual(report.rows.slice(0, 3).map((row) => [row.chassis, row.review]), [
    [null, "chassis-model"], [null, "coois"], [null, "coois-conflict"],
  ]);
});

test("vínculo duplicado ou em outro lote deixa a OP sem VIN", () => {
  const rows = [{ ...control[0], sapOp: ops[0] }, { ...control[1], sapOp: ops[0] }, { ...control[5], sapOp: ops[1] }];
  const report = bomVinReport({ name: "BC22S02", revision: "1363", ops }, rows, ops.map((op) => cooisOrder(op)));
  assert.equal(report.paired, 0);
  assert.deepEqual(report.rows.slice(0, 3).map((row) => row.review), ["chassis-lot", "vin-unconfirmed", "vin-conflict"]);
  assert.equal(pairOps(ops, rows).has(ops[0]), false);
});


test("BC10: não desloca OPs quando faltam chassis em um dia; saída por turno prevalece sobre hora civil",()=>{
 const ops=["19000004015","19000004016","19000004017","19000004018"];
 const rows=[{...at(1236,"2026-12-03","BC10LE","DWB1301"),line:"2",exitAt:"2026-12-04T00:30"},{...at(1237,"2026-12-04","BC10LE","DWB1301"),line:"2"},{...at(1238,"2026-12-04","BC10LE","DWB1301"),line:"2"}];
 const coois=ops.map((op,i)=>datedOrder(op,i<2?"2026-12-03":"2026-12-04","BC10S01"));
 const report=bomVinReport({name:"BC10S01",revision:"1301",ops},rows,coois);
 assert.deepEqual(report.rows.filter(row=>row.op).map(row=>row.chassis?.seq),[undefined,undefined,1237,1238]);
 assert.ok(report.rows.filter(row=>row.op&&row.chassis).every(row=>row.opDate===row.chassis!.exit));
 const single=bomVinReport({name:"BC10S01",revision:"1301",ops:[ops[0]]},rows,[coois[0]]);assert.equal(single.rows[0].chassis?.seq,1236);
 const noFinish=bomVinReport({name:"BC10S01",revision:"1301",ops:[ops[0]]},rows,[{...cooisOrder(ops[0],"BC10S01"),"Base do início":"2026-12-03"}]);assert.equal(noFinish.paired,0);
});


test("confirmação manual documentada permite reprogramação sem alterar datas nem duplicar VIN",()=>{
 const ops=["19000004012","19000004015"];const bom={name:"BC10S01",revision:"1301",ops};
 const rows=[{...at(1236,"2026-12-03","BC10LE","DWB1301"),line:"2",sapOp:ops[0],manualLink:{reason:"Conferido no SAP",confirmedAt:"2026-12-09T12:00:00Z"}}];
 const report=bomVinReport(bom,rows,[datedOrder(ops[0],"2026-12-02","BC10S01"),datedOrder(ops[1],"2026-12-03","BC10S01")]);
 assert.equal(report.paired,1);assert.equal(report.rows[0].opDate,"2026-12-02");assert.equal(report.rows[0].chassis?.exit,"2026-12-03");assert.match(vinLinkBasis(report.rows[0]),/Vínculo manual confirmado/);assert.equal(report.rows[1].chassis,null);
});

test("COOIS com histórico sem versão usa a data da versão completa sem depender da ordem", () => {
  const op = "19000091234";
  const bom = {name:"BC12S01",revision:"BOM 1587",ops:[op]};
  const old = datedOrder(op,"2026-11-03","BC12S01");
  const current = {...datedOrder(op,"2026-11-04","BC12S01"),"Versão de produção":1587};
  const rows = [at(10,"2026-11-04","BC12LE","DWB1587")];
  for (const source of [[old,current],[current,old]]) {
    const report = bomVinReport(bom,rows,source);
    assert.equal(report.paired,1);
    assert.equal(report.rows[0].opDate,"2026-11-04");
    assert.equal(report.rows[0].orderVersion,1587);
  }
  for (const extra of [
    {...old,"Versão de produção":1587}, {...old,"Versão de produção":1588},
    {...old,"Texto breve material":"BC10LE"}, {...old,"Quantidade da ordem":2},
  ]) assert.equal(bomVinReport(bom,rows,[current,extra]).paired,0);
});

test("versão diferente não disputa VIN e o diagnóstico conta só OPs e chassis livres", () => {
  const ops=["19000091001","19000091002","19000091003","19000091004"];
  const date="2026-11-03";
  const rows=[at(1,date),{...at(2,date),sapOp:ops[0]}];
  const source=ops.map((op,i)=>({...datedOrder(op,date),"Versão de produção":i===3?1400:1363}));
  const report=bomVinReport({name:"BC22S02",revision:"1363",ops},rows,source);
  assert.equal(report.otherVersions,1);
  assert.equal(report.paired,1);
  assert.deepEqual(report.rows[1].dayCounts,{orders:2,chassis:1});
  assert.equal(report.rows[2].review,"ambiguous-date");
  assert.equal(report.rows[3].review,"bom-version");
  assert.equal(report.rows[3].orderVersion,1400);
  assert.equal(report.chassisWithoutOp,1);
});

test("previsão pela linha: OPs livres pegam os próximos chassis livres do lote, na ordem da data da OP", () => {
  const ops = ["19000009001", "19000009002", "19000009003", "19000009004"];
  // OP 9001 casa por data; as outras não têm chassi com saída no dia.
  const rows = [
    at(2001, "2026-12-10", "BC22LE", "DWB9000", "2026-12-09T08:00"),
    at(2002, "", "BC22LE", "DWB9000", "2026-12-11T08:00"),
    at(2003, "", "BC22LE", "DWB9000", ""),
    at(2004, "", "BC10LE", "DWB9000", ""),
  ];
  const coois = [datedOrder(ops[0], "2026-12-10"), datedOrder(ops[1], "2026-12-15"), datedOrder(ops[2], "2026-12-14"), datedOrder(ops[3], "2026-12-16", "BC10S01")];
  const bom = { name: "BC22S02", revision: "9000", ops };
  const confirmed = bomVinReport(bom, rows, coois);
  assert.equal(confirmed.forecast, 0);
  assert.equal(confirmed.rows.find(r => r.op === ops[1])?.chassis, null, "sem a opção, nada é previsto");

  const report = bomVinReport(bom, rows, coois, { forecast: true });
  assert.equal(report.paired, 1, "previsão não conta como vínculo confirmado");
  assert.equal(report.forecast, 2);
  const byOp = Object.fromEntries(report.rows.filter(r => r.op).map(r => [r.op, r]));
  assert.equal(byOp[ops[0]].chassis?.seq, 2001); assert.equal(byOp[ops[0]].forecast, undefined);
  assert.equal(byOp[ops[2]].chassis?.seq, 2002, "OP com data mais cedo pega o chassi que já entrou na linha");
  assert.equal(byOp[ops[1]].chassis?.seq, 2003);
  assert.equal(byOp[ops[3]].chassis, null, "modelo incompatível com a BOM não recebe previsão");
  assert.equal(vinLinkBasis(byOp[ops[2]]), "Previsão pelo andamento da linha (a confirmar)");
  assert.match(vinSituation(byOp[ops[2]]), /^Previsto · na linha desde/);
  assert.match(vinSituation(byOp[ops[1]]), /^Previsto · próximo a entrar/);
  assert.ok(!report.rows.some(r => !r.op && (r.chassis?.seq === 2002 || r.chassis?.seq === 2003)), "chassi previsto não aparece de novo como sobra");
});
