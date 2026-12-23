// Lance les scénarios : chacun ouvre la vraie application (compilée dans out/) dans un dossier temporaire, avec un
// faux Claude. Aucune donnée de l'utilisateur n'est lue ni modifiée.
//   npm test                    tous les scénarios
//   npm test -- plantage        un seul
//   CAPTURES=dossier npm test   garde des captures d'écran
const { spawn, execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const AT_ONCE = 3
const LIMIT = 90_000
const dir = path.join(__dirname, 'scenarios')
const wanted = process.argv.slice(2)
const names = fs.readdirSync(dir).map((f) => f.replace(/\.cjs$/, '')).filter((n) => !wanted.length || wanted.includes(n))

if (!fs.existsSync(path.join(ROOT, 'out/main/index.js'))) {
  console.error("Compilez d'abord l'application : npm run build")
  process.exit(1)
}

function fixture(name) {
  const F = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `jarvis-test-${name}-`)))
  for (const d of ['bin', 'home', 'data', 'projet é/src']) fs.mkdirSync(path.join(F, d), { recursive: true })
  const script = (file, text) => fs.writeFileSync(path.join(F, 'bin', file), text, { mode: 0o755 })
  script('claude', `#!${process.execPath}\n${fs.readFileSync(path.join(__dirname, 'faux-claude.cjs'), 'utf8')}`)
  // Sans « -l » : un shell de connexion remettrait le vrai Claude en tête du PATH.
  script('shell', '#!/bin/sh\nshift\nexec /bin/sh "$@"\n')
  script('security', '#!/bin/sh\nexit 1\n') // pas d'accès au trousseau, donc pas d'appel réseau
  return F
}

function run(name) {
  const F = fixture(name)
  const env = {
    ...process.env,
    F,
    SCENARIO: path.join(dir, `${name}.cjs`),
    HOME: path.join(F, 'home'),
    SHELL: path.join(F, 'bin/shell'),
    PATH: `${path.join(F, 'bin')}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com'
  }
  delete env.ELECTRON_RUN_AS_NODE
  const args = [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-backgrounding-occluded-windows', path.join(__dirname, 'electron.cjs')]
  return new Promise((resolve) => {
    const start = Date.now()
    const child = spawn(require('electron'), args, { env, cwd: ROOT })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    const timer = setTimeout(() => {
      out += '\nECHEC trop long\n'
      child.kill('SIGKILL')
    }, LIMIT)
    child.on('close', (code) => {
      clearTimeout(timer)
      fs.rmSync(F, { recursive: true, force: true })
      const lines = out.split('\n').filter((l) => /^(OK|ECHEC|INFO)\b/.test(l))
      const good = code === 0 && lines.some((l) => l.startsWith('OK')) && !lines.some((l) => l.startsWith('ECHEC'))
      console.log(`\n${good ? '✓' : '✗'} ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)\n${lines.map((l) => '  ' + l).join('\n')}`)
      if (!good && !lines.some((l) => l.startsWith('ECHEC'))) console.log(`  arrêt inattendu (code ${code})\n${out.slice(-3000)}`)
      resolve(good)
    })
  })
}

async function main() {
  // Le binaire d'Electron n'est téléchargé qu'à la demande.
  try {
    require('electron')
  } catch {
    execFileSync(process.execPath, [path.join(ROOT, 'node_modules/electron/install.js')], { stdio: 'inherit' })
  }
  const queue = [...names]
  const results = []
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let n = queue.shift(); n; n = queue.shift()) results.push(await run(n))
    })
  )
  const bad = results.filter((r) => !r).length
  console.log(`\n${results.length - bad} scénario(s) réussi(s), ${bad} en échec`)
  process.exit(bad || !results.length ? 1 : 0)
}
main()
