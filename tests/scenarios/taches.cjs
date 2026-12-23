// Tâches planifiées : jamais en double, erreurs lisibles, arrêt propre avec Jarvis.
const task = (id, more = {}) => ({ id, projectId: 'p1', name: id, prompt: 'attendre 1500', kind: 'interval', everyMinutes: 60, dailyAt: '09:00', enabled: false, ...more })
exports.store = ({ F, project }) => ({
  projects: [project, { id: 'p2', name: 'disparu', path: `${F}/disparu` }],
  schedules: [task('courte'), task('longue', { prompt: 'attendre 60000' }), task('perdue', { projectId: 'p2' }), task('coupée', { lastOutput: 'En cours…', lastRun: 1 })]
})
exports.run = async (t) => {
  const { ok, js } = t
  const result = (id) => t.store().schedules.find((s) => s.id === id).lastOutput ?? ''
  const run = (id) => js(`window.api.runSchedule('${id}')`)
  ok('tâche coupée par un arrêt brutal : signalée au démarrage', result('coupée').startsWith('Interrompue'), result('coupée'))
  await run('courte')
  await run('courte')
  ok('résultat enregistré', await t.wait(async () => result('courte').includes('fait : attendre 1500')), result('courte'))
  ok('lancée une seule fois', t.journal().filter((l) => /^tache .*1500/.test(l)).length === 1, t.journal())
  await run('perdue')
  ok('dossier disparu : message clair, sans plantage', await t.wait(async () => result('perdue').startsWith('Impossible de lancer')), result('perdue'))

  await run('longue')
  await t.wait(async () => t.journal().some((l) => l.includes('60000')))
  const pid = Number(/^tache (\d+) .*60000/.exec(t.journal().find((l) => l.includes('60000')))[1])
  t.seen.answer = 1
  t.app.quit()
  await t.sleep(300)
  ok('quitter demande confirmation', t.seen.questions.some((q) => q.includes('tâche planifiée est en cours')), t.seen.questions)
  ok('Annuler laisse la tâche tourner', result('longue') === 'En cours…', result('longue'))
  t.seen.answer = 0
  t.app.once('will-quit', (e) => e.preventDefault())
  t.app.quit()
  const alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
  ok('quitter arrête la tâche', await t.wait(async () => !alive(), 4000))
  ok('et le note', result('longue').startsWith('Interrompue'), result('longue'))
}
