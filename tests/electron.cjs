// Démarre l'application dans le dossier du scénario et donne à celui-ci de quoi l'utiliser.
const { app, BrowserWindow, clipboard, dialog, Notification, shell } = require('electron')
const childProcess = require('child_process')
const fs = require('fs')
const path = require('path')
const { promisify } = require('util')
const { F } = process.env
const scenario = require(process.env.SCENARIO)

const seen = { links: [], questions: [], notifications: [], git: [], answer: 0 }
const setPath = app.setPath.bind(app)
app.setPath = (name, value) => setPath(name, name === 'userData' ? `${F}/data` : value)
setPath('userData', `${F}/data`)
shell.openExternal = async (url) => void seen.links.push(url)
dialog.showMessageBoxSync = (o) => (seen.questions.push(o.message), seen.answer)
dialog.showMessageBox = async (...a) => (seen.questions.push(a[a.length - 1].message), { response: seen.answer })
Notification.prototype.show = function () { seen.notifications.push(this.title) }
clipboard.writeText = () => {}
// Relevé des commandes git.
const { execFile } = childProcess
const real = execFile[promisify.custom]
childProcess.execFile = Object.assign((...a) => execFile(...a), {
  [promisify.custom]: (file, ...a) => {
    if (file === 'git') seen.git.push(a[0].join(' '))
    return real(file, ...a)
  }
})

const project = { id: 'p1', name: 'demo', path: `${F}/projet é` }
const session = (n, more = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, projectId: 'p1', title: `Discussion ${n}`, started: false, createdAt: n, ...more })
const store = { projects: [project], sessions: [session(1)], schedules: [], settings: {}, ...scenario.store?.({ F, project, session }) }
fs.writeFileSync(`${F}/data/store.json`, JSON.stringify(store))
scenario.setup?.({ F, repo: project.path, session })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let bad = 0
const ok = (name, good, detail = '') => {
  if (!good) bad++
  console.log(good ? 'OK   ' : 'ECHEC', name, good ? '' : `→ ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}
process.on('uncaughtException', (e) => {
  console.log('ECHEC erreur non prévue →', e.stack.split('\n').slice(0, 3).join(' '))
  app.exit(1)
})

require(path.join(__dirname, '../out/main/index.js'))

app.whenReady().then(async () => {
  await sleep(300)
  const win = BrowserWindow.getAllWindows()[0]
  const wc = win.webContents
  wc.on('console-message', (e) => e.level === 'error' && ok('aucune erreur dans l’interface', false, e.message))
  const js = (code) => wc.executeJavaScript(code)
  const wait = async (check, ms = 10_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await check().catch(() => false)) return true
    return false
  }
  const until = (code, ms) => wait(() => js(code), ms)
  const t = {
    F, repo: project.path, app, win, wc, seen, js, until, wait, sleep, ok, session,
    store: () => JSON.parse(fs.readFileSync(`${F}/data/store.json`, 'utf8')),
    journal: () => (fs.existsSync(`${F}/journal.txt`) ? fs.readFileSync(`${F}/journal.txt`, 'utf8').trim().split('\n') : []),
    // Bouton d'après son texte ou son titre.
    click: async (text, root = 'body') => {
      const find = `[...document.querySelectorAll(${JSON.stringify(root + ' button')})].find((b) => b.innerText.trim() === ${JSON.stringify(text)} || b.title.startsWith(${JSON.stringify(text)}))`
      if (!(await until(`!!${find}`))) throw new Error(`bouton introuvable : ${text}`)
      await js(`${find}.click()`)
      await sleep(150)
    },
    project: async () => {
      await until(`!!document.querySelector('aside.projects .item')`)
      await js(`document.querySelector('aside.projects .item').click()`)
      await until(`!!document.querySelector('.new-session')`)
    },
    row: (n) => `[...document.querySelectorAll('.item.session')].find((e) => e.querySelector('.title')?.innerText === 'Discussion ${n}')`,
    open: async (n) => {
      await js(`${t.row(n)}.click()`)
      await wait(async () => t.journal().some((l) => l.startsWith(`ouverte ${session(n).id}`)))
      await sleep(400)
    },
    screen: (side = '') => js(`[...document.querySelectorAll('.term-card${side}')].filter((e) => e.offsetParent && getComputedStyle(e).visibility === 'visible').map((e) => [...e.querySelectorAll('.xterm-rows > div')].map((d) => d.innerText.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')).join('\\n')`),
    // Frappe réelle, là où se trouve le clavier.
    type: async (text) => {
      for (const c of text) wc.sendInputEvent({ type: 'char', keyCode: c })
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
      wc.sendInputEvent({ type: 'char', keyCode: '\r' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
      await sleep(250)
    },
    focus: (side = '') => js(`[...document.querySelectorAll('.term-card${side}')].find((e) => e.offsetParent).querySelector('textarea').focus()`),
    menu: async (action) => {
      wc.send('menu:action', action)
      await sleep(250)
    },
    shot: async (name) => {
      if (!process.env.CAPTURES) return
      await sleep(500)
      fs.mkdirSync(process.env.CAPTURES, { recursive: true })
      fs.writeFileSync(path.join(process.env.CAPTURES, `${name}.png`), (await wc.capturePage()).toPNG())
    }
  }
  try {
    await wait(async () => js(`!!document.querySelector('.app')`))
    // Les scénarios tournent en même temps : chaque fenêtre se croit au premier plan.
    win.isFocused = () => true
    wc.debugger.attach()
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await scenario.run(t)
  } catch (e) {
    ok('le scénario va au bout', false, e.message)
  }
  app.exit(bad ? 1 : 0)
})
