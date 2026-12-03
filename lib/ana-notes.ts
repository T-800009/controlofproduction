import {normalize} from './materials.ts';

export type AnaNote={seq:number;id:string;op:string;material:string;text:string;author_role:string;created_at:string};
export type AnaExplanation={id:string;op:string;material:string;original:string;text:string;createdAt:string};
export const anaNoteKey=(op:string,material:string)=>JSON.stringify([op.trim(),normalize(material.trim().replace(/\.0+$/,''))]);

/** Formatting only. The saved source remains intact even when AI is unavailable. */
export function cleanExplanation(text:string){
 const value=text.trim().replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n');
 if(!value)return '';
 const sentence=value[0].toLocaleUpperCase('pt-BR')+value.slice(1);
 return /[.!?:;…]$/.test(sentence)?sentence:sentence+'.';
}

/** A rewrite cannot introduce or drop quantities, documents, OPs, PNs or SAP codes. */
export function safeExplanation(original:string,revised:unknown):revised is string{
 if(typeof revised!=='string'||!revised.trim()||revised.length>Math.min(6000,original.length*3+300))return false;
 if(/\b(?:não|nao|sem)\b/i.test(original)&&!/\b(?:não|nao|sem)\b/i.test(revised))return false;
 if(/\b(?:talvez|provavelmente|possivelmente|pode|suspeita|aparentemente|acredito|acho)\b/i.test(original)&&!/\b(?:talvez|provavelmente|possivelmente|pode|possível|possibilidade|suspeita|aparentemente|acredito|acho|hipótese)\b/i.test(revised))return false;
 const tokens=(text:string)=>(text.match(/[A-Za-z]*\d[A-Za-z\d.,\/-]*/g)||[]).map(value=>value.replace(/[.,]+$/,'').toUpperCase()).sort();
 return JSON.stringify(tokens(original))===JSON.stringify(tokens(revised));
}

export function prepareExplanations(notes:AnaNote[],revisions:Record<string,string>={}):AnaExplanation[]{
 return [...notes].sort((a,b)=>a.seq-b.seq).map(note=>({id:note.id,op:note.op,material:note.material,original:note.text,text:revisions[note.id]??cleanExplanation(note.text),createdAt:note.created_at}));
}

export function indexExplanations(explanations:AnaExplanation[]=[]){
 const map=new Map<string,AnaExplanation[]>();
 for(const note of explanations){const key=anaNoteKey(note.op,note.material),items=map.get(key)||[];items.push(note);map.set(key,items);}
 return map;
}

export function explanationFor(index:ReturnType<typeof indexExplanations>,op:string,material:string,original=false){
 const unique=(notes:AnaExplanation[])=>[...new Map(notes.map(note=>[(original?note.original:note.text).trim(),note])).values()];
 const materialNotes=unique(index.get(anaNoteKey(op,material))||[]),general=unique(index.get(anaNoteKey(op,''))||[]);
 const line=(note:AnaExplanation)=>{
  const date=note.createdAt?new Date(note.createdAt).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}):'';
  return `${date?date+' · ':''}${original?note.original:note.text}`;
 };
 return [...materialNotes.map(line),...general.map(note=>'Observação geral da OP: '+line(note))].join('\n\n');
}
