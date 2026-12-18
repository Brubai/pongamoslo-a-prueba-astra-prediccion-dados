"use strict"
const el = id => document.getElementById(id)
const mode = el("mode")
const kinds = [...mode.options].map(o => o.text)
const faces = [1,2,3,4,5,6]
let db, rows = [], busy = false
const pending = () => rows.find(r => !r.finished)
const calibration = () => rows.filter(r => r.kind === 0 && r.finished)
const now = () => new Date().toISOString()

function save(row) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction("rolls","readwrite")
    const store = tx.objectStore("rolls")
    if (row) store.put(row)
    else store.clear()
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

function initialFaceSelector(row) {
  const select = document.createElement("select")
  select.setAttribute("aria-label","Cara superior al inicio de la tirada "+row.id)
  select.add(new Option("Sin dato",""))
  for (const face of faces) select.add(new Option(face,face))
  select.value = row.initialFace ?? ""
  select.disabled = busy
  select.onchange = () => {
    const initialFace = Number(select.value) || null
    return run(async () => {
      await save({...row,initialFace})
      row.initialFace = initialFace
    },false)
  }
  return select
}

function render() {
  const current = pending()
  const samples = calibration()
  const counts = faces.map(face => samples.filter(r => r.actual === face).length)
  const trials = rows.filter(r => r.kind === 1 && r.finished)
  const locked = rows.some(r => r.kind !== 0)
  if (current) mode.selectedIndex = current.kind
  else if (locked && !mode.selectedIndex) mode.selectedIndex = 1
  mode.disabled = busy || !!current || !db
  mode.options[0].disabled = locked
  for (let i=1;i<4;i++) mode.options[i].disabled = counts.includes(0)
  el("counts").replaceChildren(...counts.map((n,i) => {
    const cell = document.createElement("span")
    cell.textContent = "⚀⚁⚂⚃⚄⚅"[i]+" ×"+n
    cell.title = "Cara "+(i+1)+": "+n+" ejemplos"
    return cell
  }))
  el("progress").value = trials.length
  el("score").textContent = trials.length+" de 10 ciegas · "+trials.filter(r => r.hit).length+" aciertos · Azar 1/6"
  el("start").disabled = busy || !!current || !db || (mode.selectedIndex === 1 && trials.length >= 10)
  el("reset").disabled = busy || !rows.length
  el("exportData").disabled = busy || !rows.length
  el("prediction").textContent = current?.guess ? "Predicción · "+current.guess : ""
  el("guide").textContent = current ? (current.kind === 3 ? "Verificá que no haya dado." : "Ahora levantá la taza y marcá la cara superior.") :
    ["Registrá al menos un ejemplo de cada cara. Al iniciar las pruebas se cierra la calibración.",
     "Hacé de 5 a 10 tiradas sin revelar el dado durante la grabación.",
     "Usá el dado. Solo se analizará el video.",
     "Agitá la taza vacía. La predicción se excluye del puntaje."][mode.selectedIndex]
  el("empty").hidden = current?.kind !== 3
  el("empty").disabled = busy
  el("faces").replaceChildren()
  if (current && current.kind !== 3) for (const face of faces) {
    const button = document.createElement("button")
    button.textContent = face
    button.disabled = busy
    button.onclick = () => finish(face)
    el("faces").append(button)
  }
  el("log").replaceChildren()
  for (const r of [...rows].reverse()) {
    const tr = el("log").insertRow()
    tr.insertCell().textContent = r.id
    tr.insertCell().textContent = kinds[r.kind]
    const initial = tr.insertCell()
    if (r.kind === 3) initial.textContent = "Sin dado"
    else initial.append(initialFaceSelector(r))
    for (const v of [r.guess ?? "—",r.actual ?? (r.finished?"Vacía":"Pendiente"),r.hit == null?"—":r.hit?"Sí":"No"]) tr.insertCell().textContent = v
    const button = document.createElement("button")
    button.textContent = "Descargar"
    const extension = r.clip.type.includes("quicktime") ? "mov" : r.clip.type.includes("mp4") ? "mp4" : "webm"
    button.onclick = () => download(r.clip,"tirada-"+r.id+"."+extension)
    tr.insertCell().append(button)
  }
}

// Each channel gets equal weight after standardizing against calibration only.
function predict(features,samples) {
  const distances = samples.map(() => 0)
  for (const [channel,values] of Object.entries(features)) {
    values.forEach((value,j) => {
      const column = samples.map(s => s.features[channel][j])
      const mean = column.reduce((a,b)=>a+b,0)/column.length
      const variance = column.reduce((a,b)=>a+(b-mean)**2,0)/column.length
      if (variance > 1e-10) column.forEach((x,i) => distances[i] += (x-value)**2/variance/values.length)
    })
  }
  const best = distances.indexOf(Math.min(...distances))
  return samples[best].actual
}

function summarize(series) {
  return series[0].flatMap((_,i) => {
    const values = series.map(frame => frame[i])
    const mean = values.reduce((a,b)=>a+b,0)/values.length
    return [mean,Math.max(...values),Math.sqrt(values.reduce((s,v)=>s+(v-mean)**2,0)/values.length)]
  })
}

function sampler(video) {
    const frames = [], bands = []
    let previous
    const canvas = document.createElement("canvas")
    canvas.width = 32
    canvas.height = 24
    const ctx = canvas.getContext("2d",{willReadFrequently:true})
    function sampleFrame() {
      ctx.drawImage(video,0,0,32,24)
      const pixels = ctx.getImageData(0,0,32,24).data
      const motion = [0,0,0,0]
      if (previous) {
        for (let i=0;i<pixels.length;i+=4) {
          const quadrant = (i%128>=64?1:0)+(i>=1536?2:0)
          motion[quadrant] += Math.abs(pixels[i+1]-previous[i+1])/192
        }
        frames.push(motion)
      }
      previous = pixels
    }
    function sampleAudio(spectrum) {
        bands.push([0,8,24,64,128,256,512].map((lo,i,edges) => {
          const hi = edges[i+1] ?? spectrum.length
          return spectrum.subarray(lo,hi).reduce((a,b)=>a+b,0)/(hi-lo)
        }))
    }
    function features(sound) {
      if (frames.length < 20) throw Error("Faltan cuadros de video.")
      const result = {video:summarize(frames)}
      if (sound) result.audio = summarize(bands)
      return result
    }
    return {sampleFrame,sampleAudio,features}
}

async function capture(sound) {
  let stream, context, recorder
  try {
    el("status").textContent = "Esperando cámara…"
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      throw Error("Abrí el enlace HTTPS en Chrome o Safari para habilitar la cámara.")
    }
    if (sound) {
      context = new AudioContext()
      await context.resume()
    }
    stream = await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:"environment"},width:{ideal:640},height:{ideal:480}},
      audio:sound
    })
    const video = el("preview")
    video.srcObject = stream
    await video.play()
    let analyser, spectrum
    if (sound) {
      analyser = context.createAnalyser()
      analyser.fftSize = 2048
      context.createMediaStreamSource(stream).connect(analyser)
      spectrum = new Uint8Array(analyser.frequencyBinCount)
    }
    const samples = sampler(video)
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
      samples.sampleFrame()
      if (sound) {
        analyser.getByteFrequencyData(spectrum)
        samples.sampleAudio(spectrum)
      }
      await new Promise(resolve=>setTimeout(resolve,40))
    }
    recorder.stop()
    await stopped
    const clip = new Blob(chunks,{type:chunks[0]?.type || recorder.mimeType})
    if (!clip.size) throw Error("Faltan datos. Repetí la grabación.")
    return {clip,features:samples.features(sound)}
  } finally {
    if (recorder?.state === "recording") recorder.stop()
    stream?.getTracks().forEach(t=>t.stop())
    context?.close()
    el("preview").srcObject = null
  }
}

async function run(action,scrollToStatus = true) {
  busy = true
  render()
  try { await action() }
  catch (e) { el("status").textContent = "No se completó la operación. "+e.message }
  finally {
    busy = false
    render()
    if (scrollToStatus && matchMedia("(max-width:750px)").matches) {
      const target = pending() ? el("guide") : el("status")
      target.scrollIntoView({block:"center"})
    }
  }
}

// On plain LAN HTTP, use the phone's camera app instead of getUserMedia.
const nativeCamera = !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder
if (nativeCamera) {
  el("start").textContent = "Abrir cámara del celular"
  el("preview").hidden = true
  el("status").textContent = "Grabá unos 5 segundos. Detené el video antes de levantar la taza y confirmá el clip."
}

async function analyzeFile(file,sound) {
  if (file.size > 100*1024*1024) throw Error("Usá un clip de menos de 100 MB.")
  const video = el("preview")
  const url = URL.createObjectURL(file)
  const samples = sampler(video)
  let context
  try {
    el("status").textContent = "Analizando el video en el celular. No levantes la taza."
    video.hidden = false
    video.autoplay = false
    video.src = url
    if (sound) {
      context = new AudioContext()
      await context.resume()
    }
    await video.play()
    video.pause()
    if (!Number.isFinite(video.duration) || video.duration < 2 || video.duration > 15) {
      throw Error("Grabá entre 2 y 15 segundos.")
    }
    let source, analyser, spectrum
    if (sound) {
      const buffer = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
        throw Error("No se pudo leer el audio. Grabá con micrófono en formato MP4 con AAC.")
      })
      source = context.createBufferSource()
      source.buffer = buffer
      analyser = context.createAnalyser()
      source.connect(analyser)
      spectrum = new Uint8Array(analyser.frequencyBinCount)
    }
    video.currentTime = 0
    await video.play()
    source?.start()
    const deadline = performance.now()+20000
    while (!video.ended) {
      if (video.error || document.hidden || performance.now()>deadline) throw Error("Se interrumpió el análisis.")
      samples.sampleFrame()
      if (sound) {
        analyser.getByteFrequencyData(spectrum)
        samples.sampleAudio(spectrum)
      }
      await new Promise(resolve=>setTimeout(resolve,40))
    }
    return {clip:new Blob([file],{type:file.type}),features:samples.features(sound)}
  } finally {
    video.pause()
    video.removeAttribute("src")
    video.load()
    video.hidden = true
    URL.revokeObjectURL(url)
    context?.close()
  }
}

function record(file) {
  return run(async () => {
    const kind = mode.selectedIndex
    const data = file ? await analyzeFile(file,kind !== 2) : await capture(kind !== 2)
    const guess = kind ? predict(data.features,calibration()) : null
    const row = {...data,id:rows.length+1,kind,guess,recorded:now(),initialFace:null}
    await save(row)
    rows.push(row)
    el("status").textContent = "Grabación guardada. Ya podés revelar."
  })
}
el("start").onclick = () => nativeCamera ? el("native").click() : record()
el("native").onchange = () => {
  const file = el("native").files[0]
  el("native").value = ""
  if (file) record(file)
}
function finish(actual) {
  return run(async () => {
    const r = pending()
    const hit = r.guess && actual ? actual === r.guess : null
    const result = {...r,actual,hit,finished:now()}
    await save(result)
    rows[rows.indexOf(r)] = result
    el("status").textContent = "Resultado guardado."
  })
}
mode.onchange = render
el("empty").onclick = () => finish(null)
el("reset").onclick = () => {
  if (confirm("¿Borrar todos los clips y resultados de esta sesión?")) run(async () => {
    await save(null)
    rows = []
    mode.selectedIndex = 0
    el("status").textContent = "Sesión nueva."
  })
}
el("exportData").onclick = () => {
  const data = rows.map(({clip,kind,...rest}) => ({...rest,kind:kinds[kind]}))
  download(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}),"tiradas.json")
}
render()
const request = indexedDB.open("dado-oculto",1)
request.onupgradeneeded = () => request.result.createObjectStore("rolls",{keyPath:"id"})
request.onerror = () => el("status").textContent = "No se pudo abrir el almacenamiento local."
request.onsuccess = () => {
  const read = request.result.transaction("rolls").objectStore("rolls").getAll()
  read.onsuccess = () => {
    db = request.result
    rows = read.result
    for (const row of rows) row.initialFace ??= null
    if (pending()) el("status").textContent = "Quedó una tirada pendiente de registrar."
    render()
  }
}
