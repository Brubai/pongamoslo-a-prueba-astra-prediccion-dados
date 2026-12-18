"use strict"
const el = id => document.getElementById(id)
const faces = [1,2,3,4,5,6]
let db, rows = [], busy = false
const pending = () => rows.find(r => !r.finished)
const now = () => new Date().toISOString()

function save(row) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction("rolls","readwrite")
    const store = tx.objectStore("rolls")
    store.put(row)
    tx.oncomplete = resolve
    tx.onabort = () => reject(tx.error)
  })
}

function download(blob,name) {
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href),30000)
}

let cameraStream, openingCamera=false
let draft=null

function cameraLive(){
  return cameraStream?.getVideoTracks()[0]?.readyState==="live"
}

function closeCamera(){
  cameraStream?.getTracks().forEach(track=>track.stop())
  cameraStream=null
  el("preview").srcObject=null
  el("cameraState").textContent="Cámara apagada"
  el("camera").textContent="Encender cámara"
  el("start").disabled=true
}

async function openCamera(){
  if(openingCamera || cameraLive()) return
  openingCamera=true
  el("camera").disabled=true
  el("cameraState").textContent="Esperando permiso de cámara…"
  try {
    cameraStream=await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:"environment"},width:{ideal:640},height:{ideal:480}},
      audio:false
    })
    const video=el("preview")
    video.srcObject=cameraStream
    await video.play()
    cameraStream.getVideoTracks()[0].onended=closeCamera
    el("cameraState").textContent="● Cámara en vivo"
    el("camera").textContent="Apagar cámara"
  } catch(error) {
    closeCamera()
    const reasons={
      NotAllowedError:"Permití el acceso a la cámara y volvé a encenderla.",
      NotFoundError:"El navegador no detecta ninguna cámara.",
      NotReadableError:"No se pudo leer la cámara. Revisá si otra aplicación la está usando.",
      AbortError:"Se interrumpió la conexión con la cámara. Volvé a encenderla."
    }
    el("cameraState").textContent=reasons[error.name] || "Cámara no disponible · "+error.message
  } finally {
    openingCamera=false
    render()
  }
}

el("camera").onclick=()=>cameraLive()?closeCamera():openCamera()
window.addEventListener("pagehide",closeCamera)
window.addEventListener("pageshow",e=>{if(e.persisted) openCamera()})

async function capture() {
  if(!cameraLive()) throw Error("Encendé la cámara para grabar.")
  const stream=new MediaStream(cameraStream.getVideoTracks())
  let recorder
  try {
    if(el("sound").checked){
      statusText("Esperando permiso del micrófono…")
      try {
        const mic=await navigator.mediaDevices.getUserMedia({
          audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}
        })
        stream.addTrack(mic.getAudioTracks()[0])
      } catch {
        throw Error("No se pudo abrir el micrófono. Revisá los permisos o desmarcá Grabar con micrófono.")
      }
    }
    const chunks = []
    const mimeType = ["video/webm","video/mp4"].find(type => MediaRecorder.isTypeSupported(type))
    recorder = new MediaRecorder(stream,mimeType ? {mimeType} : {})
    recorder.ondataavailable = e => chunks.push(e.data)
    const stopped = new Promise(resolve => recorder.onstop = resolve)
    recorder.start()
    const start = performance.now()
    while (performance.now()-start < 5000) {
      if (document.hidden || recorder.state !== "recording" || stream.getTracks().some(t=>t.readyState==="ended")) throw Error("Grabación interrumpida. Repetí la tirada.")
      el("status").textContent = "● Grabando · Agitá y apoyá la taza · "+Math.ceil((5000-performance.now()+start)/1000)+" s"
      await new Promise(resolve=>setTimeout(resolve,60))
    }
    recorder.stop()
    await stopped
    const clip = new Blob(chunks,{type:chunks[0]?.type || recorder.mimeType})
    if (!clip.size) throw Error("Faltan datos. Repetí la grabación.")
    return clip
  } finally {
    if (recorder?.state === "recording") recorder.stop()
    stream.getAudioTracks().forEach(track=>track.stop())
  }
}

const labels = {training:"Calibración",test:"Prueba ciega",validation:"Validación",confirmation:"Confirmación"}
const version = "2.1"
const minimum = 5
const mode = el("mode")
const statusText = message => el("status").textContent = message
const completed = phase => rows.filter(r=>r.phase===phase && r.finished && !r.failed)
const historic = () => rows.filter(r=>!r.phase && r.finished && r.actual && r.kind!==3)

function calibration(){
  const previous=historic().filter(r=>r.reviewFeatures?.motion).map(r=>({...r,features:r.reviewFeatures}))
  return [...previous,...completed("training").filter(r=>r.features?.motion),...rows.filter(r=>isTrial(r) && r.promotedAt)]
}

function isTrial(row){
  return ["test","validation","confirmation"].includes(row.phase) &&
    row.finished && !row.failed && faces.includes(row.actual) &&
    row.features?.motion?.length && row.features?.video?.length
}

function renderSessions(){
  const locked=busy || !!draft || !!pending()
  const available=rows.filter(r=>isTrial(r) && !r.promotedAt).length
  el("promote").textContent="Usar pruebas como calibración ("+available+")"
  el("promote").disabled=locked || !available
  el("session").disabled=locked
  el("resetSession").disabled=locked || !rows.length
  el("sessionNotice").textContent=draft || pending()
    ? "Terminá la toma pendiente antes de cambiar de sesión o calibración."
    : "Las pruebas incorporadas ayudan a predecir las próximas tiradas. Los puntajes anteriores se conservan."
}

el("promote").onclick=()=>run(async()=>{
  const added=now()
  const updates=rows.filter(r=>isTrial(r) && !r.promotedAt).map(r=>({...r,promotedAt:added}))
  if(!updates.length || pending() || draft) return
  await new Promise((resolve,reject)=>{
    const tx=db.transaction("rolls","readwrite")
    const store=tx.objectStore("rolls")
    for(const row of updates) store.put(row)
    tx.oncomplete=resolve
    tx.onabort=()=>reject(Error("No se pudo actualizar la calibración."))
  })
  const byId=new Map(updates.map(row=>[row.id,row]))
  rows=rows.map(row=>byId.get(row.id) || row)
  statusText("Pruebas incorporadas a la calibración: "+updates.length+".")
})

async function calibrationId(samples){
  const data=samples.map(r=>[r.id,r.initialFace,r.actual,r.features])
  const bytes=new TextEncoder().encode(JSON.stringify([version,data]))
  const hash=await crypto.subtle.digest("SHA-256",bytes)
  return Array.from(new Uint8Array(hash).slice(0,6),b=>b.toString(16).padStart(2,"0")).join("")
}

const filename = r => "tirada-"+r.id+"."+(r.clip.type.includes("quicktime")?"mov":r.clip.type.includes("mp4")?"mp4":"webm")

async function commit(row) {
  await save(row)
  const index = rows.findIndex(r=>r.id===row.id)
  if(index<0) rows.push(row)
  else rows[index]=row
}

async function run(action) {
  if(busy || !db) return
  busy=true
  render()
  try { await action() }
  catch(error) { statusText(error.message) }
  finally { busy=false; render() }
}

function render() {
  renderSessions()
  el("restoreBox").hidden=rows.length>0 || !!draft
  el("restore").disabled=busy
  const current=pending()
  const samples=calibration()
  const ready=samples.length>=minimum
  const audioCount=samples.filter(r=>r.features.audio?.length).length
  mode.options[1].disabled=!ready
  if(!ready) mode.value="training"
  mode.disabled=busy || !!current || !!draft
  el("phase").textContent=samples.length+" videos de calibración · mínimo "+minimum
  el("score").textContent=(ready?"Ya podés hacer pruebas. ":"Faltan "+(minimum-samples.length)+" ejemplos. ")+
    audioCount+" con sonido útil. "+(audioCount<minimum?"Desde cinco, D también compara sonidos.":"D usa sonido cuando está disponible.")
  const input=el("initial")
  input.disabled=mode.disabled
  el("sound").disabled=input.disabled
  el("camera").disabled=busy || openingCamera
  el("start").disabled=input.disabled || !input.value || !cameraLive() || openingCamera
  el("start").hidden=!!draft || !!current
  el("take").hidden=!draft
  for(const id of ["inspect","retake","confirm"]) el(id).disabled=busy || !draft
  el("importBox").hidden=mode.value!=="training" || !!current
  el("upload").disabled=input.disabled || !input.value
  const retry=!!current?.phase && !current.analyzed
  for(const id of ["retry","skip"]) {
    el(id).hidden=!retry
    el(id).disabled=busy
  }
  el("guide").textContent=draft ? "Mantené la taza cerrada hasta confirmar y terminar el análisis." : current ? (retry?"Video guardado. Mantené la taza cerrada.":"Levantá la taza y marcá el resultado real.") :
    "Usá la misma taza y la cámara fija. Mostrá el dado, agitá y apoyá la taza sin levantarla."
  const prediction=current
  el("prediction").textContent=prediction?.predictions?"D · "+prediction.guess:""
  el("distribution").textContent=prediction?.predictions?"Estimación por cara · "+prediction.predictions.D.probabilities.map((p,i)=>(i+1)+" → "+(100*p).toFixed(1)+" %").join("   "):""
  el("faces").replaceChildren()
  if(current && !retry) for(const face of (current.kind===3?[null]:faces)){
    const b=document.createElement("button")
    b.textContent=face??"Vacía"
    b.disabled=busy
    b.onclick=()=>run(async()=>{
      await commit({...current,actual:face,finished:now(),hit:current.guess && face?current.guess===face:null})
      input.value=""
      if(calibration().length===minimum && current.phase==="training") mode.value="test"
      statusText("Resultado guardado.")
    })
    el("faces").append(b)
  }
  for(const id of ["archive","exportData","review","checkAudio"]) el(id).disabled=busy || !rows.length
  el("review").disabled ||= !historic().length || !!current || !!draft
  renderPanel(rows)
  renderLog()
}

function renderLog(){
  const log=el("log")
  log.replaceChildren()
  for(const r of [...rows].reverse()){
    const tr=log.insertRow()
    tr.insertCell().textContent=r.id
    const label=labels[r.phase] || ["Calibración original","Ciega original","Sin audio","Sin dado"][r.kind]
    tr.insertCell().textContent=r.promotedAt ? label+" · Incorporada" : label
    const cell=tr.insertCell()
    if(r.phase || r.kind===3) cell.textContent=r.initialFace??"—"
    else {
      const select=document.createElement("select")
      select.add(new Option("Sin dato",""))
      for(const face of faces) select.add(new Option(face,face))
      select.value=r.initialFace??""
      select.disabled=busy || !!pending() || !!draft
      select.setAttribute("aria-label","Cara inicial de tirada "+r.id)
      select.onchange=()=>run(async()=>{
        await commit({...r,initialFace:Number(select.value)||null})
        statusText("Cara actualizada. Reanalizá los históricos para actualizar la comparación.")
      })
      cell.append(select)
    }
    for(const value of [r.guess??"—",r.failed?"Fallo técnico":r.actual??(r.finished?"—":"Pendiente"),r.hit==null?"—":r.hit?"Sí":"No"]) tr.insertCell().textContent=value
    const soundCell=tr.insertCell()
    soundCell.textContent=r.predictions?.D.usedAudio?"Usado":audioLabels[waveformCache.get(r.clip)?.status] ?? (r.phase && r.features?.audio?.length?"Disponible":"—")
    const watch=document.createElement("button")
    watch.className="watch"
    watch.textContent="▶ Ver"
    watch.setAttribute("aria-label","Ver video y sonido de la tirada "+r.id)
    watch.onclick=()=>showRecording(r,soundCell)
    const b=document.createElement("button")
    b.textContent="Descargar"
    b.onclick=()=>download(r.clip,filename(r))
    tr.insertCell().append(watch,b)
  }
}

async function analyze(clip){
  if(!usesLocalServer()) return browserAnalyze(clip)
  const response=await fetch("/analyze",{method:"POST",body:clip,signal:AbortSignal.timeout(60000)})
  if(response.status===501) throw Error("Reiniciá iniciar.py para activar el análisis local.")
  const result=await response.json()
  if(!response.ok || result.error) throw Error(result.error || "Falló el análisis.")
  return result
}

async function processClip(row){
  statusText(usesLocalServer() ? "Video guardado. Analizando en la PC…" : "Video guardado. Analizando en el navegador…")
  const features=await analyze(row.clip)
  const samples=calibration()
  if(row.phase==="test" && row.calibrationId!==await calibrationId(samples)) throw Error("La calibración cambió. Registrá el fallo técnico y repetí la prueba.")
  const predictions=row.phase==="training"?null:predictAll(features,row.initialFace,samples)
  await commit({...row,features,predictions,guess:predictions?.D.guess??null,analyzed:now()})
  statusText((features.audio?.length?"Video y sonido analizados. ":"Video analizado sin sonido útil. ")+"Ya podés revelar.")
}

for(const face of faces) el("initial").add(new Option(face,face))
el("initial").onchange=render
mode.onchange=render
async function record(file){
  const phase=mode.value
  const initialFace=Number(el("initial").value)
  if(!faces.includes(initialFace)) throw Error("Elegí la cara inicial.")
  if(file && (phase!=="training" || file.size>100*1024*1024)) throw Error("Usá un video de calibración de hasta 100 MB.")
  const samples=calibration()
  if(phase==="test" && samples.length<minimum) throw Error("Faltan ejemplos de calibración.")
  const clip=file || await capture()
  const row={id:(rows.at(-1)?.id??0)+1,phase,version,initialFace,clip,recorded:now()}
  if(phase==="test"){
    row.calibrationId=await calibrationId(samples)
    row.sampleIds=samples.map(r=>r.id)
  }
  await updateDraft("create",row)
  draft=row
  statusText("Toma lista para revisar. Todavía no está en la bitácora.")
}

// La clave de texto distingue al borrador de las tiradas numeradas.
// El alta de la tirada y la eliminación del borrador se confirman juntas.
function updateDraft(action,row){
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("rolls","readwrite")
    const store=tx.objectStore("rolls")
    tx.oncomplete=resolve
    tx.onabort=()=>reject(Error(tx.error?.name==="QuotaExceededError"
      ? "No hay espacio suficiente para guardar la toma."
      : "No se pudo actualizar la toma. Revisá si el laboratorio está abierto en otra pestaña y recargá."))
    if(action==="create"){
      store.add({id:"draft",take:row})
      return
    }
    const read=store.get("draft")
    read.onsuccess=()=>{
      if(read.result?.take.recorded!==row.recorded) return tx.abort()
      if(action==="confirm") store.add(row)
      store.delete("draft")
    }
  })
}

el("inspect").onclick=()=>showRecording(draft)
el("retake").onclick=()=>run(async()=>{
  await updateDraft("discard",draft)
  draft=null
  statusText("Toma descartada. Verificá la cara inicial antes de volver a grabar.")
})
el("confirm").onclick=()=>run(async()=>{
  const row=draft
  await updateDraft("confirm",row)
  rows.push(row)
  draft=null
  render()
  await processClip(row)
})
el("start").onclick=()=>run(()=>record())
el("upload").onchange=()=>{
  const file=el("upload").files[0]
  el("upload").value=""
  if(file) run(()=>record(file))
}
el("retry").onclick=()=>run(()=>processClip(pending()))
el("skip").onclick=()=>run(async()=>{
  if(!confirm("¿Conservar el video como fallo técnico y repetir la tirada?")) return
  await commit({...pending(),failed:true,finished:now()})
  statusText("Fallo registrado. El video se conserva.")
})

el("review").onclick=()=>run(async()=>{
  const samples=[]
  for(const row of historic()){
    statusText("Revisando histórico "+row.id+" de "+historic().length+"…")
    try {
      const {video,motion}=row.reviewFeatures || await analyze(row.clip)
      const features={video,motion}
      samples.push({...row,features})
    } catch(error) {
      if(error.message.includes("iniciar.py")) throw error
      await commit({...row,review:null,reviewError:error.message})
    }
  }
  for(const sample of samples){
    const others=samples.filter(s=>s.id!==sample.id)
    const review=others.length?predictAll(sample.features,sample.initialFace,others):null
    const original=rows.find(r=>r.id===sample.id)
    await commit({...original,review,reviewFeatures:sample.features,reviewVersion:"2.0",reviewError:null})
  }
  statusText("Históricos procesados · "+samples.length+" de "+historic().length+". Resultados exploratorios.")
})

function metadata(){
  return new Blob([JSON.stringify(rows.map(({clip,...r})=>({...r,file:filename({...r,clip})})),null,2)],{type:"application/json"})
}
el("checkAudio").onclick=()=>run(async()=>{
  const counts={ok:0,silent:0,missing:0,error:0}
  const summary=el("audioSummary")
  for(const [i,row] of rows.entries()){
    summary.textContent="Comprobando audio · "+(i+1)+" / "+rows.length
    try {
      const data=await readWaveform(row.clip)
      counts[data.status]++
    } catch { counts.error++ }
  }
  summary.textContent=Object.entries(counts).map(([key,n])=>audioLabels[key]+" "+n).join(" · ")
})
el("restore").onchange=()=>{
  const file=el("restore").files[0]
  el("restore").value=""
  if(!file || rows.length) return
  run(async()=>{
    statusText("Verificando la copia…")
    const incoming=await readArchive(file)
    await new Promise((resolve,reject)=>{
      const tx=db.transaction("rolls","readwrite")
      const store=tx.objectStore("rolls")
      const count=store.count()
      count.onsuccess=()=>{
        if(count.result) return tx.abort()
        for(const row of incoming) store.add(row)
      }
      tx.oncomplete=resolve
      tx.onabort=()=>reject(Error("No se importó la copia. Revisá el espacio y que la bitácora esté vacía."))
    })
    location.reload()
  })
}
el("exportData").onclick=()=>download(metadata(),"tiradas.json")
el("archive").onclick=()=>download(makeArchive([["tiradas.json",metadata()],...rows.map(r=>[filename(r),r.clip])]),"dado-oculto.tar")

// Cada sesión tiene una base independiente. La primera conserva la clave original.
const sessionKey="dado-oculto.sessions"
const sessions=JSON.parse(localStorage.getItem(sessionKey) || "null") ||
  {active:"dado-oculto",items:[{id:"dado-oculto",name:"Sesión original"}]}
for(const item of sessions.items) el("session").add(new Option(item.name,item.id))
el("session").value=sessions.active

function activateSession(id,newItem){
  const latest=JSON.parse(localStorage.getItem(sessionKey) || "null") || sessions
  if(newItem) latest.items.push(newItem)
  latest.active=id
  localStorage.setItem(sessionKey,JSON.stringify(latest))
  location.reload()
}
el("session").onchange=()=>activateSession(el("session").value)
el("resetSession").onclick=()=>{
  if(!confirm("¿Empezar con cero tiradas y una calibración nueva? Podés volver a los videos y resultados actuales desde Sesión.")) return
  const id="dado-oculto-"+crypto.randomUUID()
  const name="Sesión "+(sessions.items.length+1)+" · "+new Date().toLocaleDateString("es-AR")
  activateSession(id,{id,name})
}

const request=indexedDB.open(sessions.active,1)
request.onupgradeneeded=()=>request.result.createObjectStore("rolls",{keyPath:"id"})
request.onerror=()=>statusText("No se pudo abrir la bitácora.")
request.onsuccess=()=>{
  db=request.result
  const read=db.transaction("rolls").objectStore("rolls").getAll()
  read.onsuccess=()=>{
    draft=read.result.find(r=>r.id==="draft")?.take || null
    rows=read.result.filter(r=>r.id!=="draft")
    mode.value=pending()?.phase==="training" || calibration().length<minimum?"training":"test"
    if(pending()?.initialFace) el("initial").value=pending().initialFace
    if(draft){
      mode.value=draft.phase
      el("initial").value=draft.initialFace
    }
    statusText(draft?"Recuperamos una toma sin confirmar.":pending()?"Hay una tirada pendiente.":"Acomodate en el encuadre y elegí la cara inicial.")
    render()
    openCamera()
  }
}

