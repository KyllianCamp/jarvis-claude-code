// L'affichage plante : il se recharge, et Claude n'a pas été interrompu.
exports.run = async (t) => {
  const { ok, until } = t
  const crash = () => { t.wc.forcefullyCrashRenderer() }
  await t.project()
  await t.open(1)
  await t.focus()
  await t.type('avant')
  await t.wait(async () => (await t.screen()).includes('REÇU[avant]'))
  crash()
  await t.sleep(500)
  ok('l’affichage revient tout seul', await until(`!!document.querySelector('.app')`))
  ok('la discussion est réaffichée avec son contenu', await t.wait(async () => (await t.screen()).includes('REÇU[avant]')), await t.screen().catch(String))
  await t.focus()
  await t.type('après')
  ok('on continue à écrire', await t.wait(async () => (await t.screen()).includes('REÇU[après]')))
  ok('Claude n’a pas été relancé', t.journal().filter((l) => l.startsWith('ouverte')).length === 1, t.journal())
  ok('rien d’autre n’a été envoyé à Claude', t.journal().filter((l) => l.startsWith('recu')).length === 2, t.journal())
  for (let i = 0; i < 3; i++) {
    crash()
    await t.sleep(500)
    await until(`!!document.querySelector('.app')`)
  }
  ok('plantages répétés : la question est posée', t.seen.questions.some((q) => q.includes("s'arrête sans cesse")), t.seen.questions)
}
