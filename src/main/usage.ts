import { homedir } from 'os'
import { join } from 'path'
import type { Project, Session } from '../shared/types'

// Claude Code stocke les transcripts dans ~/.claude/projects/<chemin où tout sauf lettres et chiffres devient ->/<id>.jsonl
export const encode = (p: string) => p.replace(/[^a-zA-Z0-9]/g, '-')

export const projectDir = (projectPath: string) => join(homedir(), '.claude', 'projects', encode(projectPath))
export const transcriptPath = (projectPath: string, sessionId: string) => join(projectDir(projectPath), `${sessionId}.jsonl`)

// Dossier où tourne Claude pour une discussion : son worktree s'il en a un. Le transcript est rangé d'après ce dossier.
export const sessionCwd = (s: Session, p: Project) => s.worktree?.path ?? p.path
export const sessionTranscript = (s: Session, p: Project) => transcriptPath(sessionCwd(s, p), s.id)
