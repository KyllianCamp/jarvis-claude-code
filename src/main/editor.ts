import { execFile } from 'child_process'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { chmod, mkdir, rm, writeFile } from 'fs/promises'
import { homedir, tmpdir } from 'os'
import { basename, join } from 'path'
import { promisify } from 'util'
import { cleanEnv } from './env'

const run = promisify(execFile)
const ROOT = join(tmpdir(), 'jarvis-vscode')

// Commande « code » livrée avec VS Code : l'app lancée depuis le Finder ne connaît pas le PATH de l'utilisateur.
function command(): string {
  if (process.platform !== 'darwin') {
    const dirs = [...(process.env.PATH ?? '').split(':').filter(Boolean), '/usr/bin', '/snap/bin', '/usr/share/code/bin', '/opt/visual-studio-code/bin']
    const found = dirs.map((d) => join(d, 'code')).find((p) => existsSync(p))
    if (!found) throw new Error('VS Code est introuvable : la commande « code » doit être installée')
    return found
  }
  const apps = ['/Applications', join(homedir(), 'Applications')].flatMap((dir) =>
    ['Visual Studio Code.app', 'Visual Studio Code - Insiders.app'].map((app) => join(dir, app, 'Contents/Resources/app/bin/code'))
  )
  const found = [...apps, '/usr/local/bin/code', '/opt/homebrew/bin/code'].find((p) => existsSync(p))
  if (!found) throw new Error("VS Code n'est pas installé dans le dossier Applications")
  return found
}

async function code(...args: string[]) {
  try {
    await run(command(), args, { timeout: 30_000, env: cleanEnv() })
  } catch (e: any) {
    throw new Error(`VS Code ne s'est pas ouvert : ${String(e.stderr || e.message).trim().slice(-400)}`)
  }
}

// Ouvre le dossier, et le fichier à la ligne voulue. Une fenêtre déjà ouverte sur ce dossier est réutilisée.
export const openFolder = (folder: string, file?: string, line = 1) =>
  file ? code(folder, '--goto', `${join(folder, file)}:${line}`) : code(folder)

// Compare deux versions d'un fichier, copiées en lecture seule : aucune des deux n'est forcément dans un dossier.
export async function openComparison(file: string, before: { label: string; text: string }, after: { label: string; text: string }) {
  const dir = join(ROOT, createHash('sha1').update([file, before.label, after.label].join('\0')).digest('hex').slice(0, 12))
  await rm(dir, { recursive: true, force: true })
  const paths: string[] = []
  for (const [i, v] of [before, after].entries()) {
    const folder = join(dir, `${i + 1}-${v.label.replace(/[^\p{L}\p{N}._-]+/gu, '-')}`)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const path = join(folder, basename(file))
    await writeFile(path, v.text)
    await chmod(path, 0o400)
    paths.push(path)
  }
  await code('--diff', ...paths)
}
