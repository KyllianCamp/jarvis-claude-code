import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Activities, AgentGroup, Browser, BrowserPref, ClaudeEvent, Limits, MenuAction, PlanInfo, ProjectWorktree, RepoChanges, SearchHit, SessionStatus, Store, Subagent, SubagentPage, Worktree, WorktreeStatus } from '../shared/types'

const on = (channel: string, cb: (...a: any[]) => void) => {
  const h = (_e: unknown, ...a: any[]) => cb(...a)
  ipcRenderer.on(channel, h)
  return () => void ipcRenderer.removeListener(channel, h)
}

const api = {
  platform: process.platform,
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
  getStore: (): Promise<Store> => ipcRenderer.invoke('store:get'),
  saveStore: (s: Store) => ipcRenderer.invoke('store:save', s),
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:folder'),
  openPty: (id: string, cols: number, rows: number) => ipcRenderer.invoke('pty:open', id, cols, rows),
  writePty: (id: string, d: string) => ipcRenderer.send('pty:write', id, d),
  resizePty: (id: string, c: number, r: number) => ipcRenderer.send('pty:resize', id, c, r),
  closePty: (id: string) => ipcRenderer.send('pty:close', id),
  getRunning: (): Promise<string[]> => ipcRenderer.invoke('pty:running'),
  importAll: (): Promise<{ projects: number; sessions: number }> => ipcRenderer.invoke('sessions:importAll'),
  searchSessions: (q: string): Promise<SearchHit[]> => ipcRenderer.invoke('sessions:search', q),
  getMtimes: (): Promise<Record<string, number>> => ipcRenderer.invoke('sessions:mtimes'),
  getAutoTitles: (ids: string[]): Promise<Record<string, string>> => ipcRenderer.invoke('sessions:autoTitles', ids),
  listAgentFiles: (): Promise<AgentGroup[]> => ipcRenderer.invoke('agents:list'),
  readAgentFile: (path: string): Promise<string> => ipcRenderer.invoke('agents:read', path),
  saveAgentFile: (path: string, content: string): Promise<void> => ipcRenderer.invoke('agents:save', path, content),
  listPlans: (): Promise<PlanInfo[]> => ipcRenderer.invoke('plans:list'),
  readPlan: (file: string): Promise<string> => ipcRenderer.invoke('plans:read', file),
  getLimits: (): Promise<Limits | null> => ipcRenderer.invoke('limits:get'),
  getRepos: (projectId: string): Promise<string[]> => ipcRenderer.invoke('git:repos', projectId),
  listChanges: (id: string, bases: Record<string, string>, all: boolean, work = false): Promise<RepoChanges[]> => ipcRenderer.invoke('changes:list', id, bases, all, work),
  fileDiff: (id: string, repo: string, base: string, file: string, work = false): Promise<string> => ipcRenderer.invoke('changes:diff', id, repo, base, file, work),
  pushForPullRequest: (id: string, repo: string, base: string, title: string, body: string): Promise<string> =>
    ipcRenderer.invoke('changes:push', id, repo, base, title, body),
  openInEditor: (id: string, repo: string, base?: string, file?: string, work = false): Promise<void> => ipcRenderer.invoke('changes:edit', id, repo, base, file, work),
  listSubagents: (id: string): Promise<Subagent[]> => ipcRenderer.invoke('subagents:list', id),
  readSubagent: (id: string, agent: string, offset: number): Promise<SubagentPage> => ipcRenderer.invoke('subagents:read', id, agent, offset),
  getBrowsers: (): Promise<Browser[]> => ipcRenderer.invoke('links:browsers'),
  setBrowser: (b: BrowserPref) => ipcRenderer.send('links:browser', b),
  linkMenu: (url: string) => ipcRenderer.send('links:menu', url),
  setTheme: (pref: 'system' | 'dark' | 'light') => ipcRenderer.send('theme:set', pref),
  onMenu: (cb: (action: MenuAction) => void) => on('menu:action', cb),
  createWorktree: (projectId: string, sessionId: string, repo?: string): Promise<Worktree> =>
    ipcRenderer.invoke('worktree:create', projectId, sessionId, repo),
  getWorktreeStatus: (ids: string[]): Promise<Record<string, WorktreeStatus>> => ipcRenderer.invoke('worktree:status', ids),
  removeWorktree: (sessionId: string, force: boolean): Promise<void> => ipcRenderer.invoke('worktree:remove', sessionId, force),
  listWorktrees: (projectId: string): Promise<ProjectWorktree[]> => ipcRenderer.invoke('worktree:list', projectId),
  reveal: (path: string): Promise<string> => ipcRenderer.invoke('shell:reveal', path),
  runSchedule: (id: string) => ipcRenderer.invoke('schedule:run', id),
  onClaudeEvent: (cb: (id: string, e: ClaudeEvent) => void) => on('claude:event', cb),
  getActivities: (): Promise<Activities> => ipcRenderer.invoke('activity:get'),
  setViewed: (ids: string[]) => ipcRenderer.send('activity:viewed', ids),
  reportScreen: (id: string, busy: boolean) => ipcRenderer.send('activity:screen', id, busy),
  onActivities: (cb: (a: Activities) => void) => on('activity:changed', cb),
  onOpenSession: (cb: (id: string) => void) => on('session:open', cb),
  onPtyReplay: (cb: (id: string, d: string) => void) => on('pty:replay', cb),
  getResume: (): Promise<string[]> => ipcRenderer.invoke('app:resume'),
  getPrevious: (): Promise<string[]> => ipcRenderer.invoke('sessions:previous'),
  forgetPrevious: () => ipcRenderer.send('sessions:forgetPrevious'),
  getStatuses: (): Promise<Record<string, SessionStatus>> => ipcRenderer.invoke('status:get'),
  onStatuses: (cb: (s: Record<string, SessionStatus>) => void) => on('status:changed', cb),
  pathOf: (file: File): string => webUtils.getPathForFile(file),
  changesMoved: (id: string): Promise<boolean> => ipcRenderer.invoke('changes:moved', id),
  onPtyData: (cb: (id: string, d: string) => void) => on('pty:data', cb),
  onPtyStarted: (cb: (id: string) => void) => on('pty:started', cb),
  onPtyExit: (cb: (id: string) => void) => on('pty:exit', cb),
  onStoreChanged: (cb: () => void) => on('store:changed', cb)
}

contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
