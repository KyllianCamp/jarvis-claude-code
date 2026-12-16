// Si l'app est lancée depuis une session Claude Code, elle hérite de CLAUDE_CODE_* / CLAUDECODE :
// les `claude` enfants se croiraient imbriqués (ex. sans sauvegarde du transcript).
export function cleanEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue
    if (k === 'CLAUDECODE' || k === 'CLAUDE_PID' || k === 'CLAUDE_EFFORT' || k.startsWith('CLAUDE_CODE_')) continue
    env[k] = v
  }
  return { ...env, ...extra }
}
