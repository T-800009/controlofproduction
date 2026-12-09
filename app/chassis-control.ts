import { requestJson } from "@/lib/api";
import { readWorkbook } from "@/lib/xlsx-read";
import { normalize } from "@/lib/materials";
import { pack, readChassisWorkbook, unpack, type ChassisControl, type ChassisRow, type PackedChassis } from "@/lib/chassis";

type ManualLink={vin:string;op:string;lot:string;model:string;line:string;reason:string;confirmed_at:string};
function withManualLinks(rows:ChassisRow[],links:ManualLink[]=[]){
 const byVin=new Map(links.map(link=>[link.vin,link]));
 return rows.map(row=>{const link=byVin.get(row.vin);if(!link||link.lot!==row.lot||link.model!==row.model||link.line!==row.line||row.sapOp&&row.sapOp!==link.op||rows.some(other=>other.vin!==row.vin&&other.sapOp===link.op))return row;return {...row,sapOp:link.op,manualLink:{reason:link.reason,confirmedAt:link.confirmed_at}};});
}

/** Controle de produção do Rogério guardado no portal (GET /api/chassis: todos leem; só o ADM importa). */
export type ControlState = { state: "loading" | "ready" | "error"; canImport: boolean; data: ChassisControl | null; error?: string };

export async function loadChassisControl(): Promise<ControlState> {
  try {
    const payload = await requestJson("/api/chassis");
    const stored = payload?.control;
    return {
      state: "ready",
      canImport: payload?.canImport === true,
      data: stored ? { fileName: stored.fileName, importedAt: stored.importedAt, total: stored.total, rows: withManualLinks((stored.rows as PackedChassis[]).map(unpack),stored.manualLinks) } : null,
    };
  } catch (error) {
    return { state: "error", canImport: false, data: null, error: (error as Error).message };
  }
}

/** Lê só a aba de chassis e inclui a OP SAP quando a planilha informa o vínculo. */
export async function importChassisFile(file: File): Promise<{ control: ChassisControl; rows: ChassisRow[] }> {
  const x = await import("xlsx");
  const buffer = await file.arrayBuffer();
  const names = (await readWorkbook(buffer, { bookSheets: true })).SheetNames;
  const wanted = names.filter((name) => normalize(name).includes("chassi"));
  const book = await readWorkbook(buffer, { cellNF: true, ...(wanted.length ? { sheets: wanted } : {}) });
  const { rows } = readChassisWorkbook(x, book);
  const saved = await requestJson("/api/chassis", { fileName: file.name, rows: rows.map(pack) }, 60_000);
  const refreshed=await loadChassisControl();
  if(refreshed.state==='ready'&&refreshed.data)return {control:refreshed.data,rows:refreshed.data.rows};
  return { control: { fileName: saved.control.fileName, importedAt: saved.control.importedAt, total: saved.control.total, rows }, rows };
}
