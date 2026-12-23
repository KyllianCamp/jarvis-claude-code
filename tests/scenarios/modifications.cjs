// Panneau Modifications : toute la branche, non commité, et aucune gêne pour les commits de Claude.
const { execFileSync } = require('child_process')
const fs = require('fs')
const hours = (file, h) => fs.utimesSync(file, new Date(), new Date(Date.now() - h * 3600_000))
exports.setup = ({ repo }) => {
  const git = (...a) => execFileSync('git', ['-C', repo, ...a])
  const put = (f, s) => fs.writeFileSync(`${repo}/${f}`, s)
  git('init', '-q', '-b', 'main')
  put('src/ancien.ts', 'a\nb\nc\n'); put('src/milieu.ts', 'x\n'); put('supprime.txt', 'z\n'); put('refonte.ts', 'v1\n'); put('identique.ts', 'i\n'); put('droits.sh', 'd\n')
  git('add', '-A'); git('commit', '-qm', 'départ'); git('checkout', '-qb', 'refonte')
  put('refonte.ts', 'v2\n'); put('src/gros.ts', 'gros\n')
  git('add', '-A'); git('commit', '-qm', 'grosse refonte')
  put('src/ancien.ts', 'a\nB\nc\n'); hours(`${repo}/src/ancien.ts`, 26)
  put('src/milieu.ts', 'x\ny\n'); git('add', 'src/milieu.ts'); hours(`${repo}/src/milieu.ts`, 7)
  fs.chmodSync(`${repo}/droits.sh`, 0o755); hours(`${repo}/droits.sh`, 30)
  fs.rmSync(`${repo}/supprime.txt`)
  put('src/nouveau.ts', 'neuf\n')
  hours(`${repo}/identique.ts`, 3) // réenregistré à l'identique
}
exports.run = async (t) => {
  const { ok, js, until, repo } = t
  const index = () => fs.readFileSync(`${repo}/.git/index`).toString('base64')
  const before = index()
  const files = () => js(`[...document.querySelectorAll('.changes-file .file')].map((e) => e.firstChild.textContent)`)
  await t.project()
  await t.open(1)
  await t.click('Voir les fichiers modifiés')
  await t.click('Tout le dossier')
  await until(`document.querySelectorAll('.changes-file').length > 0`)
  const all = await files()
  ok('toute la branche : commité et non commité', all.length === 7 && all.includes('gros.ts') && all.includes('refonte.ts'), all)
  ok('fichier réenregistré à l’identique : absent', !all.includes('identique.ts'), all)

  await t.click('Non commité')
  await until(`!!document.querySelector('.changes-file .when')`)
  let now = await files()
  ok('non commité : le plus récent en haut', now.length === 5 && now.slice(2).join() === 'milieu.ts,ancien.ts,droits.sh', now)
  await t.shot('non-commite')
  t.seen.git.length = 0
  await t.sleep(11_000)
  ok('sans changement, une seule commande git par passage', t.seen.git.length > 0 && t.seen.git.length <= 3, t.seen.git)
  ok('l’index du dépôt n’est jamais réécrit', index() === before)
  fs.writeFileSync(`${repo}/src/ancien.ts`, 'a\nB\nc\nd\n')
  ok('une modification remonte toute seule', await until(`document.querySelector('.changes-file .file')?.firstChild.textContent === 'ancien.ts'`, 9000), await files())
  await js(`document.querySelector('.changes-file').click()`)
  ok('différence par rapport au dernier commit', await until(`document.querySelector('.diff')?.innerText.includes('-b\\n+B')`), await js(`document.querySelector('.changes-diff')?.innerText`))
  execFileSync('git', ['-C', repo, 'add', '-A']); execFileSync('git', ['-C', repo, 'commit', '-qm', 'fin'])
  ok('tout commité : le panneau le dit', await until(`document.querySelector('.changes').innerText.includes('Tout est commité')`, 9000))
}
