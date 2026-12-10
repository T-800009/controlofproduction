import type { VinRow } from "./bom-vin.ts";

export const validBarcodeVin=(value:string)=>/^[A-HJ-NPR-Z0-9]{17}$/.test(value);
export const canLabelChassis = (row: VinRow) => !row.review && validBarcodeVin(row.chassis?.vin || "");
