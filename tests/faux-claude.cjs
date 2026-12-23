// Faux Claude des tests : assez pour qu'une discussion s'ouvre, affiche du texte et réponde à la saisie.
const { spawnSync } = require('child_process')
const fs = require('fs')
const args = process.argv.slice(2)
const journal = (l) => fs.appendFileSync(process.env.F + '/journal.txt', l + '\n')

if (args[0] === '-p') {
  // Tâche planifiée : « attendre N » dure N millisecondes.
  journal(`tache ${process.pid} ${args[1]}`)
  setTimeout(() => {
    console.log(`fait : ${args[1]}`)
    journal(`fin ${args[1]}`)
  }, Number(/attendre (\d+)/.exec(args[1])?.[1] ?? 0))
} else {
  const settings = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf8'))
  const send = (command, data) => spawnSync('/bin/sh', ['-c', command], { input: JSON.stringify(data) })
  const id = process.env.JARVIS_SESSION
  journal(`ouverte ${id} ${process.stdout.columns}`)
  process.stdin.setRawMode(true)
  process.stdout.write('Faux Claude prêt\r\n')
  for (let i = 1; i <= 1500; i++) process.stdout.write(`ligne ${i}${i === 7 ? ' aiguille' : ''}\r\n`)
  process.stdout.write('Voir https://exemple.test/pr/1 pour la suite\r\n')
  process.stdout.on('resize', () => journal(`taille ${id} ${process.stdout.columns}`))
  let typed = ''
  process.stdin.on('data', (d) => {
    for (const c of d.toString().replace(/\x1b\[20[01]~/g, '')) {
      if (c === '\x03') process.exit(0)
      if (c !== '\r') {
        typed += c
        continue
      }
      const pct = /^contexte (\d+)$/.exec(typed)?.[1]
      if (pct)
        send(settings.statusLine.command, {
          model: { display_name: 'Modèle de test' },
          cost: { total_cost_usd: 1.5 },
          context_window: { used_percentage: Number(pct), context_window_size: 200000 }
        })
      if (typed === 'répondre') send(settings.hooks.Stop[0].hooks[0].command, { hook_event_name: 'Stop', last_assistant_message: 'Réponse' })
      process.stdout.write(`REÇU[${typed}]\r\n`)
      journal(`recu ${id} ${typed}`)
      typed = ''
    }
  })
}
