export const ago = (ms: number, now: number) => {
  const m = Math.max(0, Math.floor((now - ms) / 60000))
  if (m < 1) return "à l'instant"
  if (m < 60) return `il y a ${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `il y a ${h} h`
  const d = Math.floor(h / 24)
  return d < 30 ? `il y a ${d} j` : `il y a ${Math.floor(d / 30)} mois`
}
