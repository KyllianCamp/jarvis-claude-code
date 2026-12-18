// Lance une commande de compilation. Sur macOS, elle reçoit le SDK de Xcode (nécessaire pour compiler node-pty).
const { execFileSync, spawnSync } = require('child_process')

const env = { ...process.env }
if (process.platform === 'darwin' && !env.SDKROOT) {
  env.SDKROOT = execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim()
}
const [cmd, ...args] = process.argv.slice(2)
const r = spawnSync(cmd, args, { stdio: 'inherit', env })
process.exit(r.status ?? 1)
