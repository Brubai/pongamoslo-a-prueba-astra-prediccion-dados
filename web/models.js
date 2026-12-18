"use strict"

// El llamador proporciona únicamente la calibración congelada para esta serie.
function predictAll(features, initialFace, samples) {
  const isFace = n => Number.isInteger(n) && n >= 1 && n <= 6
  const labeled = samples.filter(row => isFace(row.actual))

  function nearest(channel, count, optional = false) {
    const target = features[channel]
    if (!Array.isArray(target) || !target.length || !target.every(Number.isFinite)) {
      if (optional) return []
      throw Error("Faltan datos del análisis de " + channel)
    }
    const rows = labeled.filter(row => {
      const values = row.features?.[channel]
      return Array.isArray(values) && values.length === target.length && values.every(Number.isFinite)
    })
    if (optional && rows.length < count) return []
    if (!rows.length) throw Error("Falta calibración compatible para " + channel)

    // La escala de cada componente se aprende solo de los ejemplos anteriores.
    const distances = rows.map(() => 0)
    target.forEach((value, j) => {
      const column = rows.map(row => row.features[channel][j])
      const mean = column.reduce((a, b) => a + b, 0) / rows.length
      const variance = column.reduce((sum, x) => sum + (x - mean) ** 2, 0) / rows.length
      if (variance <= 1e-10) return
      column.forEach((x, i) => {
        distances[i] += (x - value) ** 2 / variance / target.length
      })
    })
    return rows.map((row, i) => ({actual: row.actual, distance: distances[i]}))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, count)
  }

  // Un voto previo por cara evita asignar certeza absoluta con pocas muestras.
  function distribution(rows) {
    const counts = Array(6).fill(1)
    for (const row of rows) counts[row.actual - 1]++
    return counts.map(n => n / (rows.length + 6))
  }

  function result(probabilities, neighbors = []) {
    const max = Math.max(...probabilities)
    const closest = neighbors.find(row => probabilities[row.actual - 1] === max)
    const guess = closest?.actual ?? probabilities.indexOf(max) + 1
    return {guess, probabilities}
  }

  const matching = isFace(initialFace) ? labeled.filter(row => row.initialFace === initialFace) : []
  const neighbors = nearest("motion", 5)
  const prior = distribution(matching.length ? matching : labeled)
  const motion = distribution(neighbors)
  const combined = motion.map((p, i) => matching.length ? (p + prior[i]) / 2 : p)
  // El canal sonoro entra recién con cinco ejemplos de audio compatibles.
  const audioNeighbors = nearest("audio", 5, true)
  const usedAudio = audioNeighbors.length > 0
  const audio = distribution(audioNeighbors)
  const final = usedAudio ? combined.map((p, i) => (2 * p + audio[i]) / 3) : combined
  return {
    A: result(distribution(nearest("video", 1))),
    B: result(prior),
    C: result(motion, neighbors),
    D: {...result(final, neighbors), usedAudio}
  }
}
