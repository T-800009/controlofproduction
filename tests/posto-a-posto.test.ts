import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPostoFileScope, parsePostoSheet, postoByMaterial, postoLocationLabel, validatePostoRows } from "../lib/posto-a-posto.ts";

test("Posto a Posto prefere SAP, preserva postos repetidos e omite endereços em validação", () => {
  const result = parsePostoSheet([
    ["Projeto de teste"],
    ["Posto", "Part Number", "SAP", "Rack", "Localização posto a posto", "Origem do local", "Ação"],
    ["P0.5", "PROJ-1", "00001234-00", "A1", "C3", "Referência de outro lote — validar"],
    ["P2", "PROJ-1", "00001234-00", "A2", "C5"],
    ["P2", "PROJ-1", "00001234-00", "A2", "C5"],
    ["P2", "PROJ-2", "00001234-01", "", "A definir"],
    ["P3", "PROJ-1", "Pendente", "A3", "C8"],
    ["P3", "PROJ-1", "00001234-00", "A3", "C8", "", "Tirar"],
  ]);
  assert.ok(result);
  assert.equal(result.skipped, 2);
  const materials = postoByMaterial(validatePostoRows(result.rows));
  assert.deepEqual(materials.get("00001234-00")?.map(postoLocationLabel), ["P0,5 · Endereço a confirmar", "P2 · Rack A2 · C5"]);
  assert.deepEqual(materials.get("00001234-01")?.map(postoLocationLabel), ["P2 · Endereço a confirmar"]);
  assert.equal(materials.has("PROJ-1"), false);
  assert.equal(materials.has("1234-00"), false);
});

test("Posto a Posto rejeita lotes explícitos de outra revisão e dados sem posto", () => {
  const project = { name: "BC12LE", revision: "BOM 1447" };
  checkPostoFileScope("BC12_1447_Posto_a_Posto.xlsx", project);
  assert.throws(() => checkPostoFileScope("BC12S02-DWG1588.xlsx", project), /lote/);
  assert.throws(() => checkPostoFileScope("Posto a Posto BC22.xlsx", project), /modelo/);
  assert.throws(() => validatePostoRows([{ material: "00001234-00", posto: "", rack: "", location: "" }]), /inválida/);
  assert.throws(() => validatePostoRows([{ material: "00001234-00", posto: "P2", rack: "A definir", location: "" }]), /inválida/);
});
