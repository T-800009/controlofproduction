import {normalize,type Row} from './materials.ts';

export type BomQuantityChange={id:string;material:string;unit:string;quantity?:number;description?:string;reason:string;scope:'op'|'bom';ops:string[];previous:{op:string;quantity:number|null;description?:string}[];at:string;by:string};
export type BomQuantityOverride={quantity?:number;description?:string;changeId:string};
export type BomQuantityPreview={id:string;name:string;revision:string;version:string;updatedAt:string;material:string;description:string;originalDescription:string;unit:string;op:string;original:number|null;quantity:number|null;ops:string[];history:BomQuantityChange[]};
export const bomQuantityKey=(row:{material?:unknown;unit?:unknown})=>JSON.stringify([normalize(String(row.material??'').trim().replace(/\.0+$/,'')),normalize(row.unit)]);
export const validBomQuantity=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1_000_000_000;
export const validBomDescription=(value:unknown):value is string=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=240;

/** Corrections replace the consolidated quantity for one material/unit/OP.
 * Source BOM lines and SAP consumption remain available independently. */
export function bomQuantityForOp(row:Row,op:string):number|null{
 const planned=row.sapRequirements?.[op];
 if(planned)return validBomQuantity(planned.quantity)?planned.quantity:null;
 const edited=row.bomQuantityOverrides?.[op]?.quantity;
 return validBomQuantity(edited)?edited:typeof row.required==='number'&&Number.isFinite(row.required)&&row.required>=0?row.required:null;
}
export function applyBomQuantity(row:Row,op:string):Row{
 const planned=row.sapRequirements?.[op];
 if(planned){
  const override:BomQuantityOverride|undefined=row.bomQuantityOverrides?.[op];
  return {...row,required:planned.quantity,originalRequired:row.required,portalRequired:validBomQuantity(override?.quantity)?override!.quantity:row.required,requiredSource:'ZPP009',sapPlanningIssue:(planned.issues||[]).join(' '),sapUnitSource:planned.unitSource,
   ...(validBomDescription(override?.description)?{description:override!.description!.trim()}:{}),quantityCorrected:false};
 }
 const override:BomQuantityOverride|undefined=row.bomQuantityOverrides?.[op];
 if(!override)return row;
 const quantity=validBomQuantity(override.quantity),description=validBomDescription(override.description);
 if(!quantity&&!description)return row;
 return {...row,
  ...(quantity?{required:override.quantity,originalRequired:row.required,quantityCorrected:true,quantityChangeId:override.changeId}:{}),
  ...(description?{description:override.description!.trim(),originalDescription:row.description,descriptionCorrected:true,descriptionChangeId:override.changeId}:{})};
}
export function commonBomQuantity(row:Row,ops:string[]):number|null{
 const quantities=ops.map(op=>bomQuantityForOp(row,op));
 return quantities.length&&quantities.every(value=>value===quantities[0])?quantities[0]:ops.length?null:bomQuantityForOp(row,'');
}


