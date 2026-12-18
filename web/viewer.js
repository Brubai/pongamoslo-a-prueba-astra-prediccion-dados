"use strict"

const waveformCache = new WeakMap()
const audioLabels = {ok:"Con señal",silent:"Silencio",missing:"Sin pista",error:"Sin verificar"}

async function readWaveform(clip,signal){
  if(waveformCache.has(clip)) return waveformCache.get(clip)
  let data
  if(!usesLocalServer()){
    data=await browserWaveform(clip,signal)
  } else {
    const timeout=AbortSignal.timeout(30000)
    const response=await fetch("/waveform",{
      method:"POST",body:clip,signal:signal ? AbortSignal.any([signal,timeout]) : timeout
    })
    if(!response.ok) throw Error()
    data=await response.json()
  }
  if(data.status!=="missing" && (!["ok","silent"].includes(data.status) || !data.peaks?.length || !(data.duration>0))) throw Error()
  waveformCache.set(clip,data)
  return data
}

function showRecording(row, soundCell) {
  const viewer = el("viewer")
  const player = el("playback")
  const wave = el("wave")
  const ctx = wave.getContext("2d")
  const controller = new AbortController()
  const url = URL.createObjectURL(row.clip)
  let data
  let gain=1
  let frame

  el("clipTitle").textContent = soundCell ? "Tirada "+row.id : "Toma sin confirmar"
  el("videoError").hidden = true
  el("clock").textContent = ""
  player.onerror = () => { el("videoError").hidden = false }
  player.src = url
  viewer.showModal()

  function draw() {
    if (!data?.peaks?.length) return
    const {width,height} = wave
    const middle = height/2
    ctx.clearRect(0,0,width,height)
    ctx.fillStyle = "#567b72"
    for (let i=1;i<4;i++) ctx.fillRect(width*i/4,0,1,height)
    ctx.fillRect(0,middle,width,1)
    const step = width/data.peaks.length
    ctx.fillStyle = "#cafa78"
    data.peaks.forEach(([low,high],i) => {
      ctx.fillRect(i*step,middle*(1-high*gain),step,middle*(high-low)*gain)
    })
    ctx.fillStyle = "#ffb679"
    ctx.fillRect(Math.min(width-4,player.currentTime/data.duration*width),0,4,height)
    el("clock").textContent = player.currentTime.toFixed(2)+" s"
  }

  function animate(){
    draw()
    if (!player.paused && !player.ended) frame=requestAnimationFrame(animate)
  }
  player.onplay = () => {cancelAnimationFrame(frame); animate()}
  player.ontimeupdate = draw
  wave.onclick = event => {
    const rect=wave.getBoundingClientRect()
    player.currentTime = data.duration*(event.clientX-rect.left)/rect.width
    draw()
  }

  async function inspect(){
    el("timeline").hidden = true
    el("retryAudio").hidden = true
    el("audioStatus").textContent = "Leyendo la pista de audio…"
    try {
      data = await readWaveform(row.clip,controller.signal)
      if (controller.signal.aborted) return
      if (data.status==="missing") {
        el("audioStatus").textContent="El video no tiene pista de audio."
      } else {
        const peak = Math.max(...data.peaks.flat().map(Math.abs))
        gain=data.status==="silent" ? 1 : Math.max(1,Math.floor(0.94/peak))
        el("audioStatus").textContent = data.status==="silent"
          ? "Hay pista de audio, pero está en silencio o el nivel es muy bajo."
          : "Audio detectado · Pico "+(20*Math.log10(peak)).toFixed(1)+" dBFS · Escala visual ×"+gain+" · Tocá la gráfica para avanzar."
        el("ticks").replaceChildren()
        for(let i=0;i<=4;i++){
          const tick=document.createElement("span")
          tick.textContent=(data.duration*i/4).toFixed(2)+" s"
          el("ticks").append(tick)
        }
        el("timeline").hidden = false
        draw()
      }
      if(soundCell && !row.predictions?.D.usedAudio) soundCell.textContent=audioLabels[data.status]
    } catch {
      if(controller.signal.aborted) return
      el("audioStatus").textContent="No se pudo comprobar el audio. Podés reproducir el video o reintentar."
      el("retryAudio").hidden=false
    }
  }
  el("retryAudio").onclick=inspect
  viewer.onclose=()=>{
    controller.abort()
    cancelAnimationFrame(frame)
    player.onplay=player.ontimeupdate=player.onerror=wave.onclick=el("retryAudio").onclick=null
    player.pause()
    player.removeAttribute("src")
    player.load()
    URL.revokeObjectURL(url)
    viewer.onclose=null
  }
  inspect()
}
