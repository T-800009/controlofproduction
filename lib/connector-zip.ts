/** ZIP writer for the Windows connector. The original T-800 helper is stored as base64 in source. */
export function connectorZip(files:Record<string,string>):Uint8Array{
 const utf16=(text:string)=>{const bytes=new Uint8Array(2+text.length*2);bytes[0]=255;bytes[1]=254;const view=new DataView(bytes.buffer);for(let i=0;i<text.length;i++)view.setUint16(2+i*2,text.charCodeAt(i),true);return bytes;};
 const encoder=new TextEncoder(),parts:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;
 const crc=(bytes:Uint8Array)=>{let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit++)value=(value>>>1)^((value&1)?0xedb88320:0);}return (value^0xffffffff)>>>0;};
 for(const [name,text] of Object.entries(files)){
  if(!/^[A-Za-z0-9._/-]+$/.test(name)||name.includes('..'))throw Error('Nome inválido no conector.');
  let bytes:Uint8Array;
  if(name==='Apoio-SAP.exe')bytes=Uint8Array.from(atob(text),value=>value.charCodeAt(0));
  else if(name.endsWith('.vbs'))bytes=utf16(text.replace(/\r?\n/g,'\r\n'));
  // PowerShell 5.1 só lê acentos em UTF-8 com BOM; .cmd/.ps1 com quebra de linha do Windows.
  else if(name.endsWith('.ps1'))bytes=encoder.encode('\ufeff'+text.replace(/^\ufeff/,'').replace(/\r?\n/g,'\r\n'));
  else if(name.endsWith('.cmd'))bytes=encoder.encode(text.replace(/\r?\n/g,'\r\n'));
  else bytes=encoder.encode(text);
  const label=encoder.encode(name),checksum=crc(bytes),header=new Uint8Array(30+label.length),view=new DataView(header.buffer);
  view.setUint32(0,0x04034b50,true);view.setUint16(4,20,true);view.setUint16(6,0x800,true);view.setUint16(12,0x21,true);view.setUint32(14,checksum,true);view.setUint32(18,bytes.length,true);view.setUint32(22,bytes.length,true);view.setUint16(26,label.length,true);header.set(label,30);
  parts.push(header,bytes);
  const directory=new Uint8Array(46+label.length),dv=new DataView(directory.buffer);dv.setUint32(0,0x02014b50,true);dv.setUint16(4,20,true);dv.setUint16(6,20,true);dv.setUint16(8,0x800,true);dv.setUint16(14,0x21,true);dv.setUint32(16,checksum,true);dv.setUint32(20,bytes.length,true);dv.setUint32(24,bytes.length,true);dv.setUint16(28,label.length,true);dv.setUint32(42,offset,true);directory.set(label,46);central.push(directory);offset+=header.length+bytes.length;
 }
 const size=central.reduce((sum,part)=>sum+part.length,0),end=new Uint8Array(22),dv=new DataView(end.buffer);dv.setUint32(0,0x06054b50,true);dv.setUint16(8,central.length,true);dv.setUint16(10,central.length,true);dv.setUint32(12,size,true);dv.setUint32(16,offset,true);
 const out=new Uint8Array(offset+size+end.length);let position=0;for(const part of [...parts,...central,end]){out.set(part,position);position+=part.length;}return out;
}
