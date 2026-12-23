// Archiver, annuler, cocher, supprimer, vider.
exports.store = ({ session }) => ({
  sessions: [session(1), session(2), ...[3, 4, 5, 6].map((n) => session(n, { archived: true, archivedAt: Date.now() }))]
})
exports.run = async (t) => {
  const { ok, js, until } = t
  await js(`window.confirm = (m) => ((window.asked = [...(window.asked ?? []), m]), true); 0`)
  const find = (n) => t.store().sessions.find((s) => s.title === `Discussion ${n}`)
  const shown = () => js(`[...document.querySelectorAll('.item.session .title')].map((e) => e.innerText.slice(-1)).sort().join('')`)
  const pick = (n) => js(`${t.row(n)}.querySelector('input').click()`)
  const count = () => js(`(window.asked ?? []).length`)
  await t.project()
  await js(`${t.row(1)}.querySelector('[title^="Archiver"]').click()`)
  ok('archivée sans question', await t.wait(async () => find(1).archived === true) && (await count()) === 0)
  await t.click('Annuler', '.undo')
  ok('Annuler la ramène', await t.wait(async () => !find(1).archived) && (await shown()) === '12', await shown())

  await t.click('Discussions archivées')
  ok('quatre archives', (await shown()) === '3456', await shown())
  await pick(3)
  await pick(4)
  await t.shot('archives')
  ok('la barre ne déborde pas', await js(`(() => { const b = document.querySelector('.archive-bar'); return b.scrollWidth <= b.clientWidth })()`))
  await t.click('Supprimer (2)')
  ok('suppression de la sélection, après confirmation', await t.wait(async () => !find(3) && !find(4) && !!find(5)) && (await count()) === 1)
  await t.click('Annuler', '.undo')
  ok('Annuler les ramène', await t.wait(async () => find(3)?.archived && find(4)?.archived))
  await pick(5)
  await t.click('Restaurer (1)')
  ok('restauration de la sélection', await t.wait(async () => find(5) && !find(5).archived))
  await t.click('Tout vider')
  ok('tout vider ne touche que les archives', await t.wait(async () => t.store().sessions.length === 3), t.store().sessions.map((s) => s.title))
  ok('plus d’archives affichées', await until(`!document.querySelector('.archive-bar')`))
}
