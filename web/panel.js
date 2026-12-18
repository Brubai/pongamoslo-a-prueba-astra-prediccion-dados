"use strict"

function renderPanel(rows) {
  const panel = document.getElementById("panel")
  const faces = [1,2,3,4,5,6]
  const completed = rows.filter(r => r.finished && !r.failed && faces.includes(r.actual))
  const training = completed.filter(r => {
    if (!r.phase) return r.reviewFeatures?.motion
    return (r.phase === "training" || r.promotedAt) && r.features?.motion
  })
  const promoted = training.filter(r => r.promotedAt).length
  const counts = faces.map(face => training.filter(r => r.initialFace === face).length)
  const unknown = training.length - counts.reduce((a,b) => a+b,0)
  const withAudio = training.filter(r => (r.phase ? r.features : r.reviewFeatures).audio?.length).length
  const names = {A:"A · Original", B:"B · Cara inicial", C:"C · Movimiento", D:"D · Combinado"}
  const percent = value => (100*value).toLocaleString("es-AR",{maximumFractionDigits:1})+" %"

  function matrix(data) {
    const known = data.filter(r => faces.includes(r.initialFace))
    if (!known.length) return ""
    const cells = faces.map(start => {
      const group = known.filter(r => r.initialFace === start)
      const values = faces.map(end => {
        const n = group.filter(r => r.actual === end).length
        const shade = group.length ? n/group.length : 0
        return `<td style="background:rgba(75,180,122,${shade*.6})">${n}</td>`
      })
      return `<tr><th scope="row">${start}</th>${values.join("")}</tr>`
    })
    return `<div class="matrix"><table>
      <caption>Cara inicial ↓ y final → · ${known.length} de ${data.length} con ambas caras</caption>
      <thead><tr><th>↓ / →</th>${faces.map(f => `<th scope="col">${f}</th>`).join("")}</tr></thead>
      <tbody>${cells.join("")}</tbody></table></div>`
  }

  function score(label, guesses, primary = false) {
    const valid = guesses.filter(g => faces.includes(g.guess))
    const hits = valid.filter(g => g.guess === g.actual).length
    const rate = valid.length ? hits/valid.length : 0
    return `<div class="model-score ${primary ? "primary" : ""}">
      <span>${label}</span><span>${hits}/${valid.length}</span>
      <strong>${valid.length ? percent(rate) : "—"}</strong>
      <div class="meter"><div style="width:${rate*100}%"></div></div></div>`
  }

  function scores(data, key) {
    return Object.entries(names).map(([id,label]) =>
      score(label,data.map(r => ({guess:r[key]?.[id]?.guess,actual:r.actual})),id === "D")
    ).join("")
  }

  function evolution(data) {
    const trials = data.filter(r => faces.includes(r.predictions?.D?.guess))
    if (!trials.length) return ""
    let hits = 0
    const points = trials.map((row,i) => {
      if (row.predictions.D.guess === row.actual) hits++
      return [300*(i+1)/trials.length,100-100*hits/(i+1)]
    })
    const [x,y] = points.at(-1)
    return `<figure><figcaption>Aciertos acumulados de D · ${trials.length} tiradas</figcaption>
      <svg viewBox="-4 -5 308 110" role="img" aria-label="Porcentaje acumulado de aciertos de D, de 0 a 100 %. Línea punteada al 16,67 %">
        <path d="M0 0V100H300" stroke="#bccac3" fill="none"/>
        <path d="M0 83.33H300" stroke="#ad5d23" stroke-dasharray="4 3"/>
        <polyline points="${points.join(" ")}" stroke="#28755e" stroke-width="2" fill="none"/>
        <circle cx="${x}" cy="${y}" r="3" fill="#123933"/>
      </svg>La línea punteada marca el azar uniforme (16,67 %).</figure>`
  }

  function series(data,title) {
    if (!data.length) return ""
    const usedAudio = data.filter(r => r.predictions?.D?.usedAudio).length
    return `<section><h3>${title} · ${data.length} ${data.length===1 ? "prueba" : "pruebas"}</h3>
      <p>Predicciones de D con sonido · ${usedAudio} de ${data.length}</p>
      ${scores(data,"predictions")}
      ${evolution(data)}${matrix(data)}</section>`
  }

  const groups = new Map()
  for (const row of completed.filter(r => r.phase === "test")) {
    if (!groups.has(row.calibrationId)) groups.set(row.calibrationId,[])
    groups.get(row.calibrationId).push(row)
  }
  const tests = [...groups.values()].map((data,i) =>
    series(data,`Serie ${i+1} · desde #${Number(data[0].id)}`)
  ).reverse()
  const history = completed.filter(r => !r.phase)
  const reviewed = history.filter(r => r.review)
  panel.innerHTML = `
    <section><h3>Calibración · ${training.length} ${training.length===1 ? "video" : "videos"}</h3>
      <p>Mínimo de 5 videos en total, sin límite. ${withAudio} con sonido utilizable.</p>
      ${promoted ? `<p>Pruebas incorporadas a la calibración · ${promoted}. Se conserva el puntaje de cada serie original.</p>` : ""}
      <p>Videos por cara inicial · ${unknown} sin identificar</p>
      <div class="face-counts">${counts.map((n,i) =>
        `<div><b>${i+1}</b>× ${n}</div>`
      ).join("")}</div>${matrix(training)}</section>
    ${tests.join("")}
    ${series(completed.filter(r => r.phase === "validation"),"Validación anterior")}
    ${series(completed.filter(r => r.phase === "confirmation"),"Confirmación anterior")}
    ${history.length ? `<section><h3>Histórico · ${history.length} ${history.length===1 ? "tirada" : "tiradas"}</h3>
      <p>Revisión v2.0 sin audio. Cada predicción excluye su propio video y se informa por separado de las nuevas pruebas.</p>
      <p>${reviewed.length} videos con predicciones de revisión.</p>
      ${reviewed.length ? scores(reviewed,"review") : ""}${matrix(history)}</section>` : ""}`
}
