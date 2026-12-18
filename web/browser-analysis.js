"use strict"

// Usa el servidor Python local solo cuando la app corre por HTTP en esta PC.
function usesLocalServer() {
  return location.protocol === "http:" &&
    (location.hostname === "127.0.0.1" || location.hostname === "localhost")
}

function checkAborted(signal) {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError")
}

function meanValue(values) {
  return values.reduce((sum, v) => sum + v, 0) / values.length
}

function stdValue(values, avg = meanValue(values)) {
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length
  return Math.sqrt(variance)
}

function medianValue(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function loadVideoElement(url) {
  const video = document.createElement("video")
  video.muted = true
  video.playsInline = true
  video.preload = "auto"
  video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none"
  document.body.append(video)

  const ready = new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve(video)
    video.onerror = () => reject(Error("Video ilegible. Probá WebM o MP4 H.264."))
    video.src = url
  })

  const cleanup = () => {
    video.pause()
    video.onloadeddata = video.onerror = video.onended = null
    video.removeAttribute("src")
    video.load()
    video.remove()
  }

  return { video, ready, cleanup }
}

async function decodeAudioClip(clip, signal) {
  checkAborted(signal)
  const buffer = await clip.arrayBuffer()
  checkAborted(signal)
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return null
  const ctx = new AudioCtx()
  try {
    return await ctx.decodeAudioData(buffer.slice(0))
  } finally {
    await ctx.close().catch(() => {})
  }
}

async function browserWaveform(clip, signal) {
  let audioBuffer = null
  try {
    audioBuffer = await decodeAudioClip(clip, signal)
  } catch (error) {
    if (error?.name === "AbortError") throw error
  }
  checkAborted(signal)

  if (audioBuffer) {
    const rate = audioBuffer.sampleRate
    const length = Math.min(audioBuffer.length, Math.round(rate * 15))
    if (!length) throw Error("Pista de audio vacía.")

    const mono = new Float32Array(length)
    const channels = audioBuffer.numberOfChannels
    for (let c = 0; c < channels; c++) {
      const data = audioBuffer.getChannelData(c)
      for (let i = 0; i < length; i++) mono[i] += data[i] / channels
    }

    let maxAbs = 0
    for (let i = 0; i < length; i++) {
      const abs = Math.abs(mono[i])
      if (abs > maxAbs) maxAbs = abs
    }

    const bins = Math.min(600, length)
    const peaks = []
    for (let b = 0; b < bins; b++) {
      const start = Math.floor(b * length / bins)
      const end = Math.max(start + 1, Math.floor((b + 1) * length / bins))
      let low = Infinity
      let high = -Infinity
      for (let i = start; i < end; i++) {
        if (mono[i] < low) low = mono[i]
        if (mono[i] > high) high = mono[i]
      }
      peaks.push([Math.round(low * 1e6) / 1e6, Math.round(high * 1e6) / 1e6])
    }

    return {
      status: maxAbs < 0.001 ? "silent" : "ok",
      duration: length / rate,
      peaks
    }
  }

  // Si no hay audio decodificable, verificamos que al menos exista pista de video.
  const url = URL.createObjectURL(clip)
  const { video, ready, cleanup } = loadVideoElement(url)
  try {
    await ready
    checkAborted(signal)
    return {
      status: "missing",
      duration: Number.isFinite(video.duration) ? video.duration : 0,
      peaks: []
    }
  } finally {
    cleanup()
    URL.revokeObjectURL(url)
  }
}

// FFT radix-2 in-place sobre arreglos real e imaginario de longitud potencia de 2.
function fftInPlace(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = -2 * Math.PI / len
    const wStepRe = Math.cos(angle)
    const wStepIm = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextRe = wRe * wStepRe - wIm * wStepIm
        wIm = wRe * wStepIm + wIm * wStepRe
        wRe = nextRe
      }
    }
  }
}

async function browserAudioFeatures(clip) {
  let audioBuffer = null
  try {
    audioBuffer = await decodeAudioClip(clip)
  } catch {
    return null
  }
  if (!audioBuffer) return null

  const rate = 16000
  const targetLength = Math.min(15 * rate, Math.round(audioBuffer.duration * rate))
  if (targetLength < rate / 2) return null

  const offline = new OfflineAudioContext(1, targetLength, rate)
  const source = offline.createBufferSource()
  source.buffer = audioBuffer
  source.connect(offline.destination)
  source.start(0)
  const rendered = await offline.startRendering()
  const raw = rendered.getChannelData(0)

  let sum = 0
  for (let i = 0; i < raw.length; i++) sum += raw[i]
  const offset = sum / raw.length
  const samples = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) samples[i] = raw[i] - offset

  // Ventanas de 20 ms a 16 kHz.
  const size = 320
  const numWindows = Math.floor(samples.length / size)
  if (!numWindows) return null

  const rms = new Float32Array(numWindows)
  let maxRms = 0
  for (let w = 0; w < numWindows; w++) {
    let energy = 0
    const base = w * size
    for (let i = 0; i < size; i++) {
      const s = samples[base + i]
      energy += s * s
    }
    const val = Math.sqrt(energy / size)
    rms[w] = val
    if (val > maxRms) maxRms = val
  }
  if (maxRms < 0.001) return null

  const envelope = Array.from(rms, v => v / maxRms)
  const envMean = meanValue(envelope)
  const envStd = stdValue(envelope, envMean)
  let peaks = 0
  let prevAttack = false
  for (let i = 1; i < numWindows; i++) {
    const attack = envelope[i] - envelope[i - 1] > 0.15
    if (attack && !prevAttack) peaks++
    prevAttack = attack
  }
  const peakRate = peaks * 50 / numWindows

  // FFT de 512 puntos con ventana de Hann de 320 muestras (31,25 Hz por bin).
  const fftSize = 512
  const hann = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    hann[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (size - 1)))
  }

  const re = new Float32Array(fftSize)
  const im = new Float32Array(fftSize)
  const bandTotals = [0, 0, 0, 0]
  for (let w = 0; w < numWindows; w++) {
    re.fill(0)
    im.fill(0)
    const base = w * size
    for (let i = 0; i < size; i++) re[i] = samples[base + i] * hann[i]
    fftInPlace(re, im)
    for (let bin = 0; bin <= fftSize / 2; bin++) {
      const power = re[bin] * re[bin] + im[bin] * im[bin]
      if (bin < 16) bandTotals[0] += power
      else if (bin < 48) bandTotals[1] += power
      else if (bin < 128) bandTotals[2] += power
      else bandTotals[3] += power
    }
  }

  const totalPower = Math.max(bandTotals.reduce((a, b) => a + b, 0), 1e-12)
  const fractions = bandTotals.map(b => b / totalPower)
  return [envMean, envStd, peakRate, ...fractions]
}

// Estima el desplazamiento dominante de la taza sobre la mesa en escala 80x48.
function estimateTableMotion(prevGray, currGray) {
  const w = 80
  const h = 48
  const block = 8
  const radius = 5
  const dxs = []
  const dys = []

  for (let by = 18; by <= h - block; by += block) {
    for (let bx = 8; bx <= w - 8 - block; bx += block) {
      let zeroSad = 0
      for (let py = 0; py < block; py++) {
        const row = (by + py) * w + bx
        for (let px = 0; px < block; px++) {
          zeroSad += Math.abs(currGray[row + px] - prevGray[row + px])
        }
      }
      if (zeroSad / (block * block) < 2.5) continue

      let bestSad = zeroSad
      let bestDx = 0
      let bestDy = 0
      for (let dy = -radius; dy <= radius; dy++) {
        if (by + dy < 0 || by + dy + block > h) continue
        for (let dx = -radius; dx <= radius; dx++) {
          if (bx + dx < 0 || bx + dx + block > w) continue
          let sad = 0
          for (let py = 0; py < block; py++) {
            const srcRow = (by + py) * w + bx
            const dstRow = (by + py + dy) * w + bx + dx
            for (let px = 0; px < block; px++) {
              sad += Math.abs(currGray[dstRow + px] - prevGray[srcRow + px])
            }
          }
          if (sad < bestSad) {
            bestSad = sad
            bestDx = dx
            bestDy = dy
          }
        }
      }
      if (bestSad < zeroSad * 0.92) {
        dxs.push(bestDx)
        dys.push(bestDy)
      }
    }
  }

  if (dxs.length < 2) return [0, 0]
  return [medianValue(dxs) / w, medianValue(dys) / h]
}

function describeTrajectory(trajectory, fps) {
  const velocity = trajectory.map(([dx, dy]) => [dx * fps, dy * fps])
  const speed = velocity.map(([vx, vy]) => Math.hypot(vx, vy))
  const speedMax = Math.max(...speed)
  const threshold = Math.max(0.04, speedMax * 0.12)
  const active = []
  for (let i = 0; i < speed.length; i++) {
    if (speed[i] > threshold) active.push(i)
  }
  if (active.length < 3) throw Error("No se detectó movimiento suficiente sobre la mesa.")

  const stop = active.at(-1) + 1
  const brakingStart = Math.max(0, stop - Math.round(fps * 0.6))
  const braking = velocity.slice(brakingStart, stop)
  const finalSpeed = braking.map(([vx, vy]) => Math.hypot(vx, vy))

  let dispX = 0
  let dispY = 0
  const xs = []
  const ys = []
  for (const [vx, vy] of velocity) {
    dispX += vx / fps
    dispY += vy / fps
    xs.push(dispX)
    ys.push(dispY)
  }

  const accX = []
  const accY = []
  let turns = 0
  for (let i = 1; i < velocity.length; i++) {
    accX.push((velocity[i][0] - velocity[i - 1][0]) * fps)
    accY.push((velocity[i][1] - velocity[i - 1][1]) * fps)
    if (velocity[i][0] * velocity[i - 1][0] + velocity[i][1] * velocity[i - 1][1] < 0) turns++
  }

  const brakingX = braking.map(v => v[0])
  const brakingY = braking.map(v => v[1])
  const diffBrakingX = []
  const diffBrakingY = []
  for (let i = 1; i < braking.length; i++) {
    diffBrakingX.push(brakingX[i] - brakingX[i - 1])
    diffBrakingY.push(brakingY[i] - brakingY[i - 1])
  }

  const speedSum = speed.reduce((a, b) => a + b, 0)
  return [
    (stop - active[0]) / fps,
    speedSum / fps,
    speedSum / speed.length,
    speedMax,
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
    accX.length ? stdValue(accX) : 0,
    accY.length ? stdValue(accY) : 0,
    turns / (speed.length / fps),
    Math.max(...finalSpeed) - finalSpeed.at(-1),
    stdValue(finalSpeed),
    brakingX.reduce((a, b) => a + b, 0) / fps,
    brakingY.reduce((a, b) => a + b, 0) / fps,
    diffBrakingX.length ? stdValue(diffBrakingX) : 0,
    diffBrakingY.length ? stdValue(diffBrakingY) : 0
  ]
}

async function browserAnalyze(clip) {
  const url = URL.createObjectURL(clip)
  const { video, ready, cleanup } = loadVideoElement(url)
  try {
    await ready
    if (Number.isFinite(video.duration) && video.duration > 16) {
      throw Error("El video supera los 15 segundos.")
    }

    const smallCanvas = document.createElement("canvas")
    smallCanvas.width = 32
    smallCanvas.height = 24
    const smallCtx = smallCanvas.getContext("2d", { willReadFrequently: true })

    const motionCanvas = document.createElement("canvas")
    motionCanvas.width = 80
    motionCanvas.height = 48
    const motionCtx = motionCanvas.getContext("2d", { willReadFrequently: true })

    let prevSmall = null
    let prevGray = null
    let nextMs = 0
    let lastMs = 0
    const classic = []
    const trajectory = []

    const captureFrame = ms => {
      if (ms > lastMs) lastMs = ms
      if (lastMs > 16000) throw Error("El video supera los 15 segundos.")
      if (ms < nextMs) return
      nextMs = (Math.floor(ms / 40) + 1) * 40

      smallCtx.drawImage(video, 0, 0, 32, 24)
      const smallRgba = smallCtx.getImageData(0, 0, 32, 24).data
      const smallGreen = new Uint8Array(32 * 24)
      for (let i = 0, p = 1; i < smallGreen.length; i++, p += 4) smallGreen[i] = smallRgba[p]

      motionCtx.drawImage(video, 0, 0, 80, 48)
      const motionRgba = motionCtx.getImageData(0, 0, 80, 48).data
      const gray = new Uint8Array(80 * 48)
      for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
        gray[i] = Math.round(0.299 * motionRgba[p] + 0.587 * motionRgba[p + 1] + 0.114 * motionRgba[p + 2])
      }

      if (prevSmall) {
        const quadrants = [0, 0, 0, 0]
        for (let y = 0; y < 24; y++) {
          const yQuad = y >= 12 ? 2 : 0
          for (let x = 0; x < 32; x++) {
            const idx = y * 32 + x
            quadrants[yQuad + (x >= 16 ? 1 : 0)] += Math.abs(smallGreen[idx] - prevSmall[idx])
          }
        }
        classic.push(quadrants.map(sum => sum / 192))
        trajectory.push(estimateTableMotion(prevGray, gray))
      }
      prevSmall = smallGreen
      prevGray = gray
    }

    video.playbackRate = 1
    await video.play()

    await new Promise((resolve, reject) => {
      let done = false
      let timerId = null
      let rVfcId = null
      const deadline = performance.now() + 25000

      const finish = error => {
        if (done) return
        done = true
        clearTimeout(timerId)
        if (rVfcId != null && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(rVfcId)
        video.onended = video.onerror = null
        if (error) reject(error)
        else resolve()
      }

      video.onended = () => {
        try {
          captureFrame(video.currentTime * 1000)
          finish()
        } catch (error) {
          finish(error)
        }
      }
      video.onerror = () => finish(Error("No se pudo leer el video."))

      const step = (_, metadata) => {
        if (done) return
        if (performance.now() > deadline) return finish(Error("Se agotó el tiempo de análisis del video."))
        try {
          const ms = metadata ? metadata.mediaTime * 1000 : video.currentTime * 1000
          captureFrame(ms)
          if (video.ended) return finish()
          if (video.requestVideoFrameCallback) rVfcId = video.requestVideoFrameCallback(step)
          else timerId = setTimeout(step, 40)
        } catch (error) {
          finish(error)
        }
      }

      if (video.requestVideoFrameCallback) rVfcId = video.requestVideoFrameCallback(step)
      else timerId = setTimeout(step, 40)
    })

    if (classic.length < 20 || lastMs < 1900 || lastMs > 15100) {
      throw Error("Usá un video de 2 a 15 segundos con al menos 21 cuadros.")
    }

    const videoFeatures = []
    for (let q = 0; q < 4; q++) {
      const col = classic.map(row => row[q])
      const avg = meanValue(col)
      videoFeatures.push(avg, Math.max(...col), stdValue(col, avg))
    }

    const fps = classic.length * 1000 / lastMs
    return {
      motion: describeTrajectory(trajectory, fps),
      video: videoFeatures,
      audio: await browserAudioFeatures(clip)
    }
  } finally {
    cleanup()
    URL.revokeObjectURL(url)
  }
}
