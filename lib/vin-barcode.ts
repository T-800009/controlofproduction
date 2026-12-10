import JsBarcode from 'jsbarcode';

export const VIN_BARCODE_BOX={x:51,y:254,width:676,height:76,paddingY:8};
import { validBarcodeVin } from "./vin-validation.ts";
export { validBarcodeVin };

/** Code 128 contains only the 17 VIN characters. One module map serves SVG and
 * PDF, with ten white modules on each side for the scanner's quiet zones. */
export function vinBarcode(vin:string){
 if(!validBarcodeVin(vin))throw Error('VIN inválido para o código de barras. São necessários 17 caracteres válidos.');
 const encoded:{encodings?:{data:string}[]}={};
 JsBarcode(encoded,vin,{format:'CODE128',displayValue:false,width:1,margin:0});
 const data=(encoded.encodings||[]).map(value=>value.data).join('');
 if(!data||!/^[01]+$/.test(data))throw Error('Não foi possível gerar o código de barras do VIN.');
 const quiet=10,bars:{x:number;width:number}[]=[];
 for(let x=0;x<data.length;){
  if(data[x]==='0'){x++;continue;}
  const start=x;while(data[x]==='1')x++;
  bars.push({x:start+quiet,width:x-start});
 }
 return {vin,data,bars,modules:data.length+quiet*2,quiet};
}
