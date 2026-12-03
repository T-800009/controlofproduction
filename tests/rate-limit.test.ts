// Freio por endereço (memória do Worker): consulta e devolução de PDF sem senha.
import test from "node:test";
import assert from "node:assert/strict";
import { allowRequest, record, underLimit } from "../worker/rate-limit.ts";

test("allowRequest: conta cada pedido e libera de novo quando a janela vence", () => {
  const key = "teste:" + crypto.randomUUID();
  for (let i = 0; i < 3; i++) assert.equal(allowRequest(key, 3, 60_000, 1_000), true);
  assert.equal(allowRequest(key, 3, 60_000, 1_000), false);
  assert.equal(allowRequest(key, 3, 60_000, 61_001), true, "janela nova");
});

test("underLimit/record: só o que gravou conta (PDF recusado não gasta a cota)", () => {
  const key = "upload:" + crypto.randomUUID();
  for (let i = 0; i < 30; i++) {
    assert.equal(underLimit(key, 30, 5_000), true);
    record(key, 3_600_000, 5_000);
  }
  assert.equal(underLimit(key, 30, 5_000), false, "31º PDF na mesma hora é freado");
  assert.equal(underLimit(key, 30, 5_000 + 3_600_001), true, "na hora seguinte volta");
});
