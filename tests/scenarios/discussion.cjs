// Ouvrir une discussion, écrire, suivre un lien, chercher, voir le contexte utilisé, glisser un fichier.
const fs = require('fs')
exports.run = async (t) => {
  const { ok, js, until } = t
  await t.project()
  await t.open(1)
  ok('Claude s’affiche', await t.wait(async () => (await t.screen()).includes('Voir https://exemple.test')))
  await t.focus()
  await t.type('bonjour')
  ok('la frappe arrive à Claude', await t.wait(async () => (await t.screen()).includes('REÇU[bonjour]')), await t.screen())

  const at = await js(`(() => { const r = [...document.querySelectorAll('.xterm-rows > div')].find((d) => d.innerText.includes('https://')); const b = r.querySelector('span').getBoundingClientRect(); return [Math.round(b.left + 100), Math.round(b.top + b.height / 2)] })()`)
  t.wc.sendInputEvent({ type: 'mouseMove', x: at[0], y: at[1] + 40 })
  await t.sleep(150)
  t.wc.sendInputEvent({ type: 'mouseMove', x: at[0], y: at[1] })
  await t.sleep(300)
  for (const type of ['mouseDown', 'mouseUp']) t.wc.sendInputEvent({ type, x: at[0], y: at[1], button: 'left', clickCount: 1 })
  ok('un lien s’ouvre dans le navigateur', await t.wait(async () => t.seen.links[0] === 'https://exemple.test/pr/1', 3000), t.seen.links)

  await t.focus()
  await t.type('contexte 82')
  ok('contexte utilisé dans le bandeau', await until(`document.querySelector('.sh-context')?.innerText.includes('82')`), await js(`document.querySelector('.session-header').innerText`))
  ok('modèle et coût au survol', /Modèle de test[\s\S]*1,50/.test(await js(`document.querySelector('.sh-context').title`)))
  ok('contexte presque plein signalé dans la liste', await until(`${t.row(1)}.innerText.includes('contexte 82')`))
  await t.shot('discussion')

  await t.menu('find')
  ok('barre de recherche', await until(`document.activeElement?.placeholder === 'Chercher dans la discussion'`))
  for (const c of 'aiguille') t.wc.sendInputEvent({ type: 'char', keyCode: c })
  ok('trouve un passage 1 500 lignes plus haut', await t.wait(async () => /ligne 7 aiguille/.test(await t.screen())), await t.screen())
  ok('nombre de résultats', await until(`document.querySelector('.find-bar .muted').innerText === '1 / 1'`), await js(`document.querySelector('.find-bar').innerText`))
  await t.shot('recherche')
  for (const type of ['keyDown', 'keyUp']) t.wc.sendInputEvent({ type, keyCode: 'Escape' })
  ok('Échap ferme la recherche et rend le clavier', await until(`!document.querySelector('.find-bar') && !!document.activeElement.closest('.term-card')`))

  const file = `${t.F}/capture d'écran (1).png`
  fs.writeFileSync(file, '')
  const [x, y] = await js(`(() => { const b = document.querySelector('.term-card').getBoundingClientRect(); return [Math.round(b.left + b.width / 2), Math.round(b.top + b.height / 2)] })()`)
  const data = { items: [], files: [file], dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await t.wc.debugger.sendCommand('Input.dispatchDragEvent', { type, x, y, data })
  await t.sleep(300)
  await t.type('')
  const got = t.journal().find((l) => l.includes('.png'))
  ok('fichier glissé : chemin inséré, espaces protégés', got?.trimEnd().endsWith(`capture\\ d\\'écran\\ \\(1\\).png`), got)
}
