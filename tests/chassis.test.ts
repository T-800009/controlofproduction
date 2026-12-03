// Controle de produção (chassi × lote × datas da linha) e vínculo explícito OP ↔ chassi.
import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { bomLotNumber, exitShort, exitText, lineOrder, lotForBom, lotNumber, pack, pairOps, readChassisWorkbook, sortOps, unpack } from "../lib/chassis.ts";

/** Data do Excel (número de série), sem fuso: 2026-10-06 15:30 → 46301,645… */
const serial = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 86_400_000 + 25569;
const HEADER = ["Aux", "Chassi Número\nVIN Nr", "Modelo\nModel", "Ordem de Produção\nProduction Order", "Linha \n1 ou 2\nAssy line", "Data da Entrada\nAssy Line In", "Data & Horário Saída\nAssy Line Out", "Data Saída\nAssy Line Out", "Cliente Final\nEnd Customer", "Ordem de Produção"];

function workbook() {
  const chassi = [
    ["", "", "", "", "", "", "", "", "", ""],
    ["", "", "", "", "", "Original Car Set", "", "", "STATUS", ""],
    HEADER,
    [1, "TESTE0000000001", "BC22LE", "DWB1339", "1", serial(2026, 10, 5, 10, 30), serial(2026, 10, 7), serial(2026, 10, 6), "Cliente Ficticio", "***"],
    // fora de ordem na planilha: entrou antes do Aux 3
    [3, "TESTE0000000003", "BC22LE", "DWB1363", "1", serial(2026, 10, 6, 22, 30), serial(2026, 10, 8, 4, 30), serial(2026, 10, 7), "", ""],
    [2, "TESTE0000000002", "BC22LE", "DWB1363", "1", serial(2026, 10, 6, 15, 30), serial(2026, 10, 7), serial(2026, 10, 7), "", ""],
    [4, "teste0000000004 ", "BC22LE", "DWB1363", "1", "09/10/2026 00:30", "", "", "", ""],
    [5, "TESTE0000000005", "BC22LE", "DWB1363", "2", "---", "", "", "", ""],
    [6, "", "", "", "", "", "", "", "", ""],
    [7, "TESTE0000000002", "BC22LE", "DWB1363", "1", "", "", "", "duplicado", ""],
  ];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Resumo"], ["Nome", "Salário"], ["Pessoa Ficticia", 1]]), "Planilha Resumo para RH");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Chassi Número\nVIN Nr", "Ordem de Produção", "Data Saída"], ["PATIO000000001", "DWB1363", serial(2026, 1, 1)]]), "Situação Pátio");
  const sheet = XLSX.utils.aoa_to_sheet(chassi);
  sheet.G4.z = "d/m/yy h:mm";
  sheet.G6.z = "mm-dd-yy";
  XLSX.utils.book_append_sheet(book, sheet, "Controle de Chassi");
  return XLSX.read(XLSX.write(book, { type: "array", bookType: "xlsx" }), { type: "array", cellNF: true });
}

test("lê a aba Controle de Chassi (e não a do pátio): chassi, lote, linha, entrada e saída", () => {
  const { sheet, rows } = readChassisWorkbook(XLSX, workbook());
  assert.equal(sheet, "Controle de Chassi");
  assert.equal(rows.length, 5, "linha sem chassi e chassi repetido ficam de fora");
  assert.deepEqual(rows[1], { seq: 3, vin: "TESTE0000000003", model: "BC22LE", lot: "DWB1363", line: "1", entry: "2026-10-06T22:30", exit: "2026-10-07", exitAt: "2026-10-08T04:30" });
  assert.equal(rows[3].vin, "TESTE0000000004", "maiúsculo e sem espaço");
  assert.equal(rows[3].entry, "2026-10-09T00:30", "data em texto dd/mm/aaaa hh:mm");
  assert.equal(rows[4].entry, "", "--- não é data");
  // "Data Saída" (dia de produção) vale mais que "Data & Horário Saída"
  assert.equal(rows[0].exit, "2026-10-06");
  assert.equal(rows[0].exitAt, "2026-10-07T00:00");
  assert.equal(rows[2].exitAt, "2026-10-07");
  // o portal guarda só estas colunas: cliente e a aba do RH não saem do computador
  assert.doesNotMatch(JSON.stringify(rows.map(pack)), /Cliente|Ficticio|Salário/);
  assert.deepEqual(unpack(pack(rows[1])), rows[1]);
  assert.deepEqual(pack(rows[1]).slice(7), ["", "2026-10-08T04:30"]);
});

test("planilha sem a aba do controle explica o que falta", () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Material", "Quantidade"], ["1", 2]]), "Plan1");
  assert.throws(() => readChassisWorkbook(XLSX, book), /Chassi Número \(VIN\).*Ordem de Produção/);
});

test("lote da BOM pelo número: BOM 1363 → DWB1363; datas no nome não confundem", () => {
  assert.equal(lotNumber("DWB1363"), 1363);
  assert.equal(lotNumber("DW0032"), 32);
  assert.equal(lotNumber("School Bus"), null);
  assert.equal(bomLotNumber({ name: "BC22S02", revision: "BOM 1363" }), 1363);
  assert.equal(bomLotNumber({ name: "BC22X", revision: "OP1268 · 02/09/2026" }), 1268);
  assert.equal(bomLotNumber({ name: "BC22X", revision: "02/09/2026" }), null);
  const { rows } = readChassisWorkbook(XLSX, workbook());
  const found = lotForBom(rows, { name: "BC22S02", revision: "BOM 1363" });
  assert.equal(found.lot, "DWB1363");
  assert.equal(found.chassis.length, 4);
  assert.equal(lotForBom(rows, { name: "BC22S02", revision: "BOM 1400" }).lot, "");
});

test("chassi em linha só é vinculado à OP registrada na mesma linha da planilha", () => {
  const bom = { name: "BC22S02", revision: "BOM 1363" };
  const book = workbook();
  const sheet = book.Sheets["Controle de Chassi"];
  const ops = ["19000003210", "19000003078", "19000003057", "19000003241", "19000003300"];
  const legacy = lotForBom(readChassisWorkbook(XLSX, book).rows, bom).chassis;
  assert.equal(pairOps(ops, legacy).size, 0);
  assert.equal(pack(legacy.find((row) => row.seq === 4)!).length, 7);
  XLSX.utils.sheet_add_aoa(sheet, [["OP SAP"], [""], [19000003210], ["00019000003078"], [19000003057], [19000003241], [""], [19000003078]], { origin: "K3" });
  const { chassis } = lotForBom(readChassisWorkbook(XLSX, book).rows, bom);
  assert.deepEqual(lineOrder(chassis).map((row) => row.seq), [2, 3, 4, 5], "entrada na linha; quem não entrou fica no fim");
  assert.deepEqual(sortOps(["19000003210", "19000003057", "19000003078", "19000003057"]), ["19000003057", "19000003078", "19000003210"]);
  const pairs = pairOps(ops, chassis);
  assert.equal(pairs.get("19000003057")?.vin, "TESTE0000000004");
  assert.equal(pairs.get("19000003078")?.vin, "TESTE0000000002");
  assert.equal(pairs.get("19000003210")?.vin, "TESTE0000000003");
  assert.equal(pairs.get("19000003241")?.vin, "TESTE0000000005");
  assert.equal(pairs.get("19000003300"), undefined);
  assert.equal(unpack(pack(chassis[0])).sapOp, "19000003210");
  assert.deepEqual(pack(chassis[0]).slice(7), ["19000003210", "2026-10-08T04:30"]);
  assert.equal(pack(chassis.find((row) => row.seq === 4)!).length, 8);
  assert.equal(exitText(pairs.get("19000003057")), "na linha desde 09/10/2026");
  assert.equal(exitText(pairs.get("19000003210")), "07/10/2026");
  assert.equal(exitText(pairs.get("19000003241")), "ainda não entrou na linha");
  assert.equal(exitText(undefined), "vínculo OP × VIN a confirmar");
  assert.deepEqual([exitShort(pairs.get("19000003057")), exitShort(pairs.get("19000003210")), exitShort(pairs.get("19000003241"))], ["linha", "07/10", "—"]);
  XLSX.utils.sheet_add_aoa(sheet, [["0415"]], { origin: "K7" });
  assert.throws(() => readChassisWorkbook(XLSX, book), /OP SAP inválida na linha 7/);
});
