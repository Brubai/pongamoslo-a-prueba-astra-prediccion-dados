function makeArchive(files){
  const parts=[]
  for(const [name,blob] of files){
    const header=new Uint8Array(512)
    const write=(offset,text)=>header.set(new TextEncoder().encode(text),offset)
    const octal=(number,length)=>number.toString(8).padStart(length,"0")
    write(0,name)
    write(100,"0000644")
    write(108,"0000000")
    write(116,"0000000")
    write(124,octal(blob.size,11))
    write(136,octal(Math.floor(Date.now()/1000),11))
    write(148,"        ")
    write(156,"0")
    write(257,"ustar")
    write(263,"00")
    write(148,octal(header.reduce((sum,b)=>sum+b,0),6)+"\0 ")
    parts.push(header,blob,new Uint8Array((512-blob.size%512)%512))
  }
  return new Blob([...parts,new Uint8Array(1024)],{type:"application/x-tar"})
}

// Lee solo el formato TAR que exporta esta aplicación. Ninguna ruta se escribe en disco.
async function readArchive(file){
  const files=new Map()
  const invalid=()=>{throw Error("Copia incompleta o inválida. Usá el archivo TAR de Videos y datos.")}
  let offset=0
  while(offset+512<=file.size){
    const header=await file.slice(offset,offset+512).text()
    if(header.startsWith("\0")) break
    const name=header.split("\0")[0]
    const size=parseInt(header.slice(124,135),8)
    offset+=512
    if(!Number.isSafeInteger(size) || size<=0 || offset+size>file.size || files.has(name)) invalid()
    files.set(name,file.slice(offset,offset+size))
    offset+=Math.ceil(size/512)*512
  }
  if(!files.has("tiradas.json")) invalid()
  const records=JSON.parse(await files.get("tiradas.json").text())
  if(!Array.isArray(records) || !records.length || records.length+1!==files.size) invalid()
  const types={webm:"video/webm",mp4:"video/mp4",mov:"video/quicktime"}
  for(const row of records){
    const ext=row.file?.split(".").pop()
    if(!Number.isSafeInteger(row.id) || row.id<1 || !Object.hasOwn(types,ext) ||
       row.file!=="tirada-"+row.id+"."+ext || !files.has(row.file)) invalid()
    if(row.calibrationId && !/^[a-f0-9]{12}$/.test(row.calibrationId)) invalid()
    for(const face of [row.initialFace,row.actual,row.guess]){
      if(face!=null && ![1,2,3,4,5,6].includes(face)) invalid()
    }
    row.clip=new Blob([await files.get(row.file).arrayBuffer()],{type:types[ext]})
    delete row.file
  }
  return records
}
