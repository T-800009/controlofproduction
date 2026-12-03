// Creates test-only documents and disposable certificates. No fixture or network is read.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {PDFDocument,PDFName,PDFHexString,PDFString}=require('pdf-lib');
async function simplePdf(number,field='Assinatura_Producao'){
 const doc=await PDFDocument.create();
 doc.addPage([400,300]).drawText('Synthetic return test');
 const info=doc.context.lookup(doc.context.trailerInfo.Info);
 info.set(PDFName.of('WBYDScrapForm'),PDFString.of(number));
 doc.getForm().createTextField(field).acroField.dict.set(PDFName.of('FT'),PDFName.of('Sig'));
 return new Uint8Array(await doc.save({useObjectStreams:false}));
}
/** Disposable test identity (key + self-signed certificate), reusable across signatures. */
function syntheticIdentity(signer='Synthetic Signer'){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-identity-'));
 try{
  const key=path.join(temp,'key.pem'),cert=path.join(temp,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN='+signer,'-days','1','-sha256'],{stdio:'pipe'});
  return {key:fs.readFileSync(key,'utf8'),cert:fs.readFileSync(cert,'utf8')};
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
async function signPdf(source,field='Assinatura_Producao',signer='Synthetic Signer',identity=null){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-pdf-sign-'));
 try{
  const doc=await PDFDocument.load(source,{updateMetadata:false});
  const signature=doc.context.obj({Type:'Sig',Filter:'Adobe.PPKLite',SubFilter:'adbe.pkcs7.detached',ByteRange:[0,9999999999,9999999999,9999999999],Contents:PDFHexString.of('0'.repeat(16384)),Name:PDFString.of(signer)});
  const signatureRef=doc.context.register(signature),target=doc.getForm().getField(field);
  target.acroField.dict.set(PDFName.of('V'),signatureRef);
  // Incremental update, like Adobe: previous signed bytes are never rewritten.
  const sourceBuffer=Buffer.from(source),previous=[...sourceBuffer.toString('latin1').matchAll(/startxref\s+(\d+)\s+%%EOF/g)].at(-1);
  if(!previous)throw Error('Synthetic PDF xref not found');
  const objects=[[target.ref,target.acroField.dict],[signatureRef,signature]].sort((a,b)=>a[0].objectNumber-b[0].objectNumber),offsets=[];
  let appendix='\n';
  for(const [ref,value] of objects){offsets.push([ref,sourceBuffer.length+Buffer.byteLength(appendix,'latin1')]);appendix+=`${ref.objectNumber} ${ref.generationNumber} obj\n${value.toString()}\nendobj\n`;}
  const xref=sourceBuffer.length+Buffer.byteLength(appendix,'latin1');
  appendix+='xref\n';
  for(const [ref,offset] of offsets)appendix+=`${ref.objectNumber} 1\n${String(offset).padStart(10,'0')} ${String(ref.generationNumber).padStart(5,'0')} n \n`;
  const infoRef=doc.context.trailerInfo.Info;
  appendix+=`trailer\n<< /Size ${signatureRef.objectNumber+1} /Root ${doc.context.trailerInfo.Root.toString()}${infoRef?' /Info '+infoRef.toString():''} /Prev ${previous[1]} >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes=Buffer.concat([sourceBuffer,Buffer.from(appendix,'latin1')]),raw=bytes.toString('latin1');
  const gap=/\/Contents\s*(<0{16384}>)/.exec(raw),range=[...raw.matchAll(/\/ByteRange\s*\[[^\]]+\]/g)].at(-1);
  if(!gap||!range)throw Error('Synthetic signature placeholder not found');
  const begin=gap.index+gap[0].indexOf('<'),end=begin+gap[1].length;
  const actual=`/ByteRange [0 ${begin} ${end} ${bytes.length-end}]`;
  if(actual.length>range[0].length)throw Error('Synthetic range placeholder too small');
  bytes.write(actual.padEnd(range[0].length,' '),range.index,'latin1');
  const input=path.join(temp,'content.bin'),key=path.join(temp,'key.pem'),cert=path.join(temp,'cert.pem'),output=path.join(temp,'signature.der');
  fs.writeFileSync(input,Buffer.concat([bytes.subarray(0,begin),bytes.subarray(end)]));
  if(identity){fs.writeFileSync(key,identity.key);fs.writeFileSync(cert,identity.cert);}
  else execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN='+signer,'-days','1','-sha256'],{stdio:'pipe'});
  execFileSync('openssl',['cms','-sign','-binary','-noattr','-md','sha256','-in',input,'-signer',cert,'-inkey',key,'-outform','DER','-out',output],{stdio:'pipe'});
  const hex=fs.readFileSync(output).toString('hex');
  if(hex.length>16384)throw Error('Synthetic CMS placeholder too small');
  bytes.write(hex.padEnd(16384,'0'),begin+1,'latin1');
  return new Uint8Array(bytes);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
/** Test-only simulation of selecting a box with Adobe's Digitally Sign tool. */
async function signManualPdf(source,slot,signer='Synthetic Signer',name='Signature1'){
 const doc=await PDFDocument.load(source,{updateMetadata:false});
 const info=doc.context.lookup(doc.context.trailerInfo.Info);
 const boxes=info.lookup(PDFName.of('WBYDSignatureBoxes')).decodeText();
 const selected=boxes.split(';').find(entry=>entry.startsWith(slot+':'));
 if(!selected)throw Error('Synthetic manual signature box not found');
 const [coordinates,index='0']=selected.split(':')[1].split('@');
 const target=doc.getPage(Number(index));
 const field=doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Widget',FT:'Sig',T:PDFString.of(name),Rect:coordinates.split(',').map(Number),P:target.ref,F:4}));
 const annots=target.node.Annots()||doc.context.obj([]);
 annots.push(field);target.node.set(PDFName.of('Annots'),annots);
 doc.getForm().acroForm.addField(field);
 return signPdf(await doc.save({useObjectStreams:false,updateFieldAppearances:false}),name,signer);
}
module.exports={simplePdf,signPdf,syntheticIdentity,signManualPdf};
