import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { type Activities, type AgentGroup, type MenuAction, type PlanInfo, type Project, type Schedule, type Session, type Store, type ProjectWorktree, type SearchHit, type SessionStatus, type Worktree, type WorktreeStatus } from '../../shared/types'
import { Terminal, terminals } from './Terminal'
import { Schedules } from './Schedules'
import { PlansList, PlanView } from './Plans'
import { AgentFilesList, AgentFileView, confirmLeaveAgentFile } from './AgentFiles'
import { ago } from './util'
import { BesideIcon, CloseIcon, PlusIcon, PowerIcon, RestoreIcon, SettingsIcon, SidebarIcon } from './icons'
import { contextLevel } from './SessionHeader'
import { SessionPane, type Side } from './SessionPane'
import { ActivityDot, ActivityLabel, needsYou, shownState } from './activity'
import { keysIn, TICKET_EXAMPLE, ticketsOf, ticketUrl } from './tickets'
import { LimitsWidget } from './ActivityWidget'
import { Changes } from './Changes'
import { AnimatedList, Presence, Segmented, slideColumns } from './motion'
import { shortcut } from './platform'
import { Settings, useBrowser, usePalette, useTheme } from './Settings'
import { WorktreeBadge } from './Worktree'

const uuid = () => crypto.randomUUID()
const TABS = [['sessions', 'Discussions'], ['plans', 'Plans'], ['agents', 'Agents'], ['schedules', 'Tâches']] as const
type View = (typeof TABS)[number][0]
const DEFAULT_TITLE = 'Nouvelle discussion'
const UNDO_MS = 8000 // temps laissé pour annuler
const CONTEXT_ALERT = 70 // à partir de là, le contexte utilisé apparaît aussi dans la liste

export function App() {
  const [store, setStore] = useState<Store>({ projects: [], sessions: [], schedules: [] })
  const [projectId, setProjectId] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  // Seconde discussion, affichée à côté de l'active (à sa gauche ou à sa droite).
  const [sideId, setSideId] = useState<string | null>(null)
  const [sideLeft, setSideLeft] = useState(false)
  const [findId, setFindId] = useState<string | null>(null) // discussion où l'on cherche
  const [tabsOf, setTabsOf] = useState<Record<string, boolean>>({}) // discussions affichées qui ont des onglets d'agents
  const [statuses, setStatuses] = useState<Record<string, SessionStatus>>({}) // contexte utilisé, modèle, coût
  const [previous, setPrevious] = useState<string[]>([]) // ouvertes la dernière fois que Jarvis tournait
  const [showArchived, setShowArchived] = useState(false) // liste des discussions archivées
  const [picked, setPicked] = useState<Set<string>>(new Set()) // archives cochées
  const [undo, setUndo] = useState<{ text: string; sessions: Session[] } | null>(null)
  const [opened, setOpened] = useState<string[]>([]) // sessions dont le terminal est monté
  const [running, setRunning] = useState<Set<string>>(new Set()) // discussions ouvertes : processus Claude actif
  const [gen, setGen] = useState<Record<string, number>>({}) // incrémenté pour relancer un terminal terminé
  const [onlyOpen, setOnlyOpen] = useState(false)
  // Menu des projets replié : seule la colonne des discussions reste. Mémorisé d'une session à l'autre.
  const [navCollapsed, setNavCollapsed] = useState(() => {
    try {
      return localStorage.getItem('navCollapsed') === '1'
    } catch {
      return false
    }
  })
  const [showSettings, setShowSettings] = useState(false)
  const [themePref, setThemePref, theme] = useTheme()
  const [palette, setPalette] = usePalette()
  const [browser, setBrowser] = useBrowser()
  const toggleNav = () => slideColumns('aside.sessions, main', () =>
    setNavCollapsed((c) => {
      try {
        localStorage.setItem('navCollapsed', c ? '0' : '1')
      } catch {
        /* stockage indisponible */
      }
      return !c
    })
  )
  const [view, setView] = useState<View>('sessions')
  const [activities, setActivities] = useState<Activities>({}) // ce que fait Claude dans les discussions ouvertes
  const [plans, setPlans] = useState<PlanInfo[]>([])
  const [planFile, setPlanFile] = useState<string | null>(null)
  const [agentGroups, setAgentGroups] = useState<AgentGroup[]>([])
  const [agentFile, setAgentFile] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [contentHits, setContentHits] = useState<Map<string, SearchHit>>(new Map()) // discussions dont le contenu correspond
  const [mtimes, setMtimes] = useState<Record<string, number>>({})
  const [now, setNow] = useState(Date.now())
  const [wtStatus, setWtStatus] = useState<Record<string, WorktreeStatus>>({}) // état git des worktrees des discussions
  const [repos, setRepos] = useState<Record<string, string[]>>({}) // dépôts git par projet : lui-même, ou ceux qu'il contient
  const [changesId, setChangesId] = useState<string | null>(null) // discussion dont on affiche les modifications
  const searchRef = useRef<HTMLInputElement>(null)
  const [otherWts, setOtherWts] = useState<ProjectWorktree[]>([]) // worktrees du projet sans discussion liée
  const [creating, setCreating] = useState(false) // création d'un worktree en cours

  useEffect(() => {
    loadFromMain()
      // Après un plantage de l'affichage : on revient à la discussion qui était à l'écran.
      .then(() => window.api.getResume())
      .then(([id, other]) => {
        if (id) revealRef.current(id)
        else window.api.getPrevious().then(setPrevious)
        if (!other) return
        setOpened((o) => [...new Set([...o, other])])
        setSideId(other)
      })
    return window.api.onStoreChanged(loadFromMain)
  }, [])

  useEffect(() => {
    window.api.getRunning().then((ids) => setRunning(new Set(ids)))
    const offStart = window.api.onPtyStarted((id) => {
      setRunning((r) => new Set(r).add(id))
      // Le dossier du worktree vient peut-être d'être recréé.
      window.api.getWorktreeStatus([id]).then((st) => setWtStatus((w) => ({ ...w, ...st })))
    })
    const offExit = window.api.onPtyExit((id) =>
      setRunning((r) => {
        const n = new Set(r)
        n.delete(id)
        return n
      })
    )
    return () => {
      offStart()
      offExit()
    }
  }, [])

  useEffect(() => {
    window.api.getActivities().then(setActivities)
    return window.api.onActivities(setActivities)
  }, [])
  useEffect(() => {
    window.api.getStatuses().then(setStatuses)
    return window.api.onStatuses(setStatuses)
  }, [])
  useEffect(() => window.api.setViewed(view === 'sessions' ? [activeId, sideId].filter((id) => id !== null) : []), [view, activeId, sideId])
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), UNDO_MS)
    return () => clearTimeout(t)
  }, [undo])
  useEffect(() => setPicked(new Set()), [projectId, showArchived])
  // Clic sur une notification.
  useEffect(() => window.api.onOpenSession((id) => revealRef.current(id)), [])

  // Dernier état du store, pour appliquer le résultat d'appels asynchrones sans écraser des changements récents.
  const storeRef = useRef(store)
  const revealRef = useRef<(id: string) => void>(() => {})
  // Seul point d'écriture : la référence est à jour tout de suite, deux modifications rapprochées se cumulent.
  const commit = (next: Store) => {
    storeRef.current = next
    setStore(next)
    return window.api.saveStore(next)
  }
  const loadFromMain = () =>
    window.api.getStore().then((s) => {
      storeRef.current = s
      setStore(s)
    })

  // Titre automatique : uniquement pour les discussions encore au titre par défaut ou déjà titrées automatiquement.
  const syncTitles = () => {
    const ids = storeRef.current.sessions.filter((s) => !s.archived && (s.title === DEFAULT_TITLE || s.autoTitled)).map((s) => s.id)
    if (!ids.length) return
    window.api.getAutoTitles(ids).then((titles) => {
      const cur = storeRef.current
      let changed = false
      const sessions = cur.sessions.map((s) => {
        const t = titles[s.id]
        if (!t || t === s.title || !(s.title === DEFAULT_TITLE || s.autoTitled)) return s
        changed = true
        return { ...s, title: t, autoTitled: true }
      })
      if (!changed) return
      const next = { ...cur, sessions }
      commit(next)
    })
  }

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return // fenêtre masquée : rien à rafraîchir
      setNow(Date.now())
      window.api.getMtimes().then(setMtimes)
      syncTitles()
      const wtIds = storeRef.current.sessions.filter((s) => s.worktree && !s.archived).map((s) => s.id)
      if (wtIds.length) window.api.getWorktreeStatus(wtIds).then(setWtStatus)
    }
    tick()
    const t = setInterval(tick, 15_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [store.sessions.length])

  useEffect(() => {
    if (view === 'plans') window.api.listPlans().then(setPlans)
    if (view === 'agents') window.api.listAgentFiles().then(setAgentGroups)
  }, [view])

  // Dépôt git ? (active les worktrees) + worktrees existants du projet qui ne sont liés à aucune discussion.
  const refreshWorktrees = () => {
    if (!projectId) {
      setOtherWts([])
      return
    }
    const pid = projectId
    let stale = false // changement de projet pendant la lecture
    window.api.getRepos(pid).then((list) => setRepos((r) => ({ ...r, [pid]: list })))
    window.api.listWorktrees(pid).then((list) => {
      if (stale) return
      setOtherWts(list.filter((w) => !w.main && !storeRef.current.sessions.some((s) => s.worktree?.path === w.path)))
    })
    return () => void (stale = true)
  }
  useEffect(() => refreshWorktrees() || undefined, [projectId, store.sessions.length])

  const lastActivity = (s: Session) => mtimes[s.id] ?? s.createdAt

  // Recherche dans le contenu des conversations (en plus des titres), avec un léger délai de frappe.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return setContentHits(new Map())
    let stale = false // une réponse lente ne doit pas remplacer celle d'une recherche plus récente
    const t = setTimeout(
      () => window.api.searchSessions(q).then((hits) => !stale && setContentHits(new Map(hits.map((h) => [h.id, h])))),
      250
    )
    return () => {
      stale = true
      clearTimeout(t)
    }
  }, [query, store.sessions.length])

  const update = (patch: Partial<Store>) => {
    commit({ ...storeRef.current, ...patch })
  }

  const addProject = async () => {
    const path = await window.api.pickFolder()
    if (!path) return
    const p: Project = { id: uuid(), name: path.split('/').pop() || path, path }
    update({ projects: [...store.projects, p] })
    setProjectId(p.id)
  }

  const importAll = async () => {
    const r = await window.api.importAll()
    await loadFromMain()
    alert(`${r.projects} projet(s) créé(s), ${r.sessions} conversation(s) importée(s)`)
  }

  const removeProject = (id: string) => {
    store.sessions.filter((s) => s.projectId === id).forEach((s) => window.api.closePty(s.id))
    update({
      projects: store.projects.filter((p) => p.id !== id),
      sessions: store.sessions.filter((s) => s.projectId !== id),
      schedules: store.schedules.filter((s) => s.projectId !== id)
    })
    if (projectId === id) setProjectId(null)
  }

  // Nouvelle discussion, isolée dans un worktree git si demandé (par défaut : réglage « Worktree auto » du projet).
  // `existing` reprend un worktree déjà présent sur le disque ; `repo` choisit le dépôt si le projet en contient plusieurs.
  const addSession = async (inWorktree = isRepo && !!project?.autoWorktree, existing?: Worktree, repo?: string) => {
    if (!projectId || creating) return
    const id = uuid()
    let worktree = existing
    if (inWorktree && !worktree) {
      setCreating(true)
      try {
        worktree = await window.api.createWorktree(projectId, id, repo)
      } catch (e: any) {
        return alert(`Impossible de créer le worktree :\n${e.message ?? e}`)
      } finally {
        setCreating(false)
      }
    }
    const s: Session = {
      id,
      projectId,
      title: DEFAULT_TITLE,
      started: false,
      createdAt: Date.now(),
      ...(worktree && { worktree })
    }
    const cur = storeRef.current
    const next = { ...cur, sessions: [s, ...cur.sessions] }
    await commit(next)
    openSession(s.id)
  }

  // Supprime le dossier du worktree (la branche reste : la discussion le recrée si on la rouvre).
  const dropWorktree = async (id: string) => {
    window.api.closePty(id)
    try {
      await window.api.removeWorktree(id, false)
    } catch (e: any) {
      if (!confirm(`Le worktree contient des modifications non commitées.\n${e.message ?? e}\n\nForcer la suppression ?`)) return
      try {
        await window.api.removeWorktree(id, true)
      } catch (e2: any) {
        return alert(e2.message ?? String(e2))
      }
    }
    window.api.getWorktreeStatus([id]).then((st) => setWtStatus((w) => ({ ...w, ...st })))
    refreshWorktrees()
  }

  // Monte le terminal d'une discussion, ce qui lance Claude s'il ne tourne pas.
  const mount = (id: string) => {
    // Terminal encore monté mais processus terminé : on le remonte pour relancer Claude.
    if (opened.includes(id) && !running.has(id)) setGen((g) => ({ ...g, [id]: (g[id] ?? 0) + 1 }))
    setOpened((o) => (o.includes(id) ? o : [...o, id]))
    setPrevious((p) => p.filter((x) => x !== id))
  }

  const openSession = (id: string) => {
    setView('sessions')
    mount(id)
    if (id === sideId) focusSide()
    else setActiveId(id)
  }

  // Les deux côtés gardent leur place : seul celui qui a le clavier change.
  const focusSide = () => {
    if (!sideId) return
    const s = storeRef.current.sessions.find((x) => x.id === sideId)
    if (s) setProjectId(s.projectId)
    setActiveId(sideId)
    setSideId(activeId)
    setSideLeft(!sideLeft)
  }

  // Ouvre une discussion à côté de l'active, à la place de celle qui s'y trouvait.
  const openBeside = (id: string) => {
    if (!activeId || id === activeId) return openSession(id)
    setView('sessions')
    mount(id)
    setSideId(activeId)
    setSideLeft(sideId ? !sideLeft : true)
    setActiveId(id)
    const s = storeRef.current.sessions.find((x) => x.id === id)
    if (s) setProjectId(s.projectId)
    setTimeout(() => terminals.get(id)?.focus(), 50)
  }

  // Retire une discussion de l'écran ; l'autre côté, s'il y en a un, prend toute la place.
  const leave = (id: string) => {
    if (id === activeId) setActiveId(sideId)
    if (id === activeId || id === sideId) setSideId(null)
    if (id === findId) setFindId(null)
  }

  const reopenPrevious = () => {
    const [first, ...others] = previous
    setPrevious([])
    window.api.forgetPrevious()
    setOpened((o) => [...new Set([...o, ...others])])
    revealSession(first)
  }

  const revealSession = (id: string) => {
    const s = storeRef.current.sessions.find((x) => x.id === id)
    if (!s || !confirmLeaveAgentFile()) return
    setProjectId(s.projectId)
    openSession(id)
  }
  revealRef.current = revealSession

  // Fermer : arrête le processus Claude ; la discussion reste dans la liste et se rouvre d'un clic (--resume).
  const closeSession = (id: string) => {
    window.api.closePty(id)
    setOpened((o) => o.filter((x) => x !== id))
    leave(id)
  }

  const patchSession = (id: string, patch: Partial<Session>) =>
    update({ sessions: storeRef.current.sessions.map((s) => (s.id === id ? { ...s, ...patch } : s)) })

  const setTickets = (id: string, tickets: string[]) => {
    const cur = storeRef.current
    const next = { ...cur, sessions: cur.sessions.map((s) => (s.id === id ? { ...s, tickets, jiraKey: undefined } : s)) }
    commit(next)
  }

  // Lie un ou plusieurs tickets (clés ou URL Jira) à une discussion.
  const addTickets = (id: string, raw: string) => {
    const session = storeRef.current.sessions.find((s) => s.id === id)
    const keys = keysIn(raw)
    if (!session || keys.length === 0) return alert(`Clé de ticket invalide (ex. ${TICKET_EXAMPLE})`)
    setTickets(id, [...new Set([...ticketsOf(session), ...keys])])
  }

  // « Supprimer » archive : la discussion disparaît des listes, puis est effacée après 15 jours.
  const archiveSession = (id: string) => {
    const s = storeRef.current.sessions.find((x) => x.id === id)
    if (!s) return
    if (running.has(id) && !confirm('Archiver cette discussion ? Claude y sera arrêté.')) return
    if (s.worktree && wtStatus[id]?.exists !== false && confirm(`Supprimer aussi le worktree ${s.worktree.branch} ? (la branche est conservée)`))
      dropWorktree(id)
    closeSession(id)
    patchSession(id, { archived: true, archivedAt: Date.now() })
    setUndo({ text: 'Discussion archivée', sessions: [s] })
  }

  const unpick = (ids: string[]) => setPicked((p) => new Set([...p].filter((id) => !ids.includes(id))))

  const restoreSessions = (ids: string[]) => {
    const cur = storeRef.current
    setUndo({ text: ids.length > 1 ? `${ids.length} discussions restaurées` : 'Discussion restaurée', sessions: cur.sessions.filter((s) => ids.includes(s.id)) })
    update({ sessions: cur.sessions.map((s) => (ids.includes(s.id) ? { ...s, archived: false, archivedAt: undefined } : s)) })
    unpick(ids)
  }

  const deleteSessions = (ids: string[]) => {
    if (ids.length > 1 && !confirm(`Supprimer définitivement ces ${ids.length} discussions archivées ?`)) return
    ids.forEach(closeSession)
    const cur = storeRef.current
    setUndo({ text: ids.length > 1 ? `${ids.length} discussions supprimées` : 'Discussion supprimée', sessions: cur.sessions.filter((s) => ids.includes(s.id)) })
    update({ sessions: cur.sessions.filter((s) => !ids.includes(s.id)) })
    unpick(ids)
  }

  // Remet les discussions telles qu'elles étaient avant la dernière action.
  const cancelLast = () => {
    if (!undo) return
    const before = new Map(undo.sessions.map((s) => [s.id, s]))
    const cur = storeRef.current.sessions
    update({ sessions: [...cur.map((s) => before.get(s.id) ?? s), ...undo.sessions.filter((s) => !cur.some((x) => x.id === s.id))] })
    setUndo(null)
  }

  const project = store.projects.find((p) => p.id === projectId)
  const projectRepos = (projectId && repos[projectId]) || []
  const isRepo = !!project && projectRepos.includes(project.path)
  const q = query.trim().toLowerCase()
  const live = store.sessions.filter((s) => !s.archived)
  const archivedAll = store.sessions.filter((s) => s.archived)
  const results = q
    ? live
        .filter((s) => s.title.toLowerCase().includes(q) || contentHits.has(s.id))
        .sort((a, b) => lastActivity(b) - lastActivity(a))
    : []
  const sessions = (showArchived ? archivedAll : live)
    .filter((s) => s.projectId === projectId)
    .filter((s) => !onlyOpen || running.has(s.id))
    .sort((a, b) => lastActivity(b) - lastActivity(a))
  const archivedHere = archivedAll.filter((s) => s.projectId === projectId)
  const countOf = (pid: string) => live.filter((s) => s.projectId === pid).length
  const waitingOf = (pid: string) => live.filter((s) => s.projectId === pid && needsYou(s.id, activities)).length
  const openCountOf = (pid: string) => live.filter((s) => s.projectId === pid && running.has(s.id)).length

  // Discussions ouvertes dans l'ordre des projets puis de la liste, pour passer de l'une à l'autre au clavier.
  const openOrder = store.projects.flatMap((p) =>
    live.filter((s) => s.projectId === p.id && running.has(s.id)).sort((a, b) => b.createdAt - a.createdAt)
  )
  const step = (list: Session[], by: number) => {
    const i = list.findIndex((s) => s.id === activeId)
    const next = list[i === -1 ? 0 : (i + by + list.length) % list.length]
    if (next) revealSession(next.id)
  }
  const onMenu = (action: MenuAction) => {
    const active = view === 'sessions' ? activeId : null
    if (action === 'settings') setShowSettings(true)
    else if (action === 'nav') toggleNav()
    else if (action === 'search') {
      if (navCollapsed) toggleNav()
      setTimeout(() => searchRef.current?.select())
    } else if (action === 'new') {
      if (project && confirmLeaveAgentFile()) addSession()
    } else if (action === 'next') step(openOrder, 1)
    else if (action === 'previous') step(openOrder, -1)
    else if (action === 'waiting') step(openOrder.filter((s) => needsYou(s.id, activities)), 1)
    else if (action === 'find' && active) setFindId(findId === active ? null : active)
    else if (action === 'beside' && active) {
      // Déjà côte à côte : on revient à une seule. Sinon, avec la prochaine discussion ouverte.
      const other = openOrder[(openOrder.findIndex((s) => s.id === active) + 1) % openOrder.length]
      if (sideId) leave(sideId)
      else if (other && other.id !== active) openBeside(other.id)
    } else if (action === 'changes' && active) setChangesId(changesId === active ? null : active)
    else if (action === 'close' && active && running.has(active)) closeSession(active)
  }
  const menuRef = useRef(onMenu)
  menuRef.current = onMenu
  useEffect(() => window.api.onMenu((a) => menuRef.current(a)), [])

  const tabs = <Segmented className="tabs" options={TABS} value={view} onChange={(v) => confirmLeaveAgentFile() && setView(v)} />

  // Discussions à l'écran, de gauche à droite.
  const panes = (view !== 'sessions' ? [] : sideId && sideLeft ? [sideId, activeId] : [activeId, sideId])
    .map((id) => store.sessions.find((s) => s.id === id))
    .filter((s) => s !== undefined)
  const sideOf = (id: string): Side => (panes.length < 2 ? 'full' : panes[0].id === id ? 'left' : 'right')
  const split = panes.length > 1

  // Sens d'entrée des pages : du côté de l'onglet choisi ; simple fondu si l'on change de projet ou de discussion.
  const shown = useRef({ view, dir: 0 })
  const tabAt = (v: View) => TABS.findIndex(([id]) => id === v)
  if (shown.current.view !== view) shown.current = { view, dir: Math.sign(tabAt(view) - tabAt(shown.current.view)) }
  const { dir } = shown.current
  useEffect(() => void (shown.current.dir = 0), [projectId, activeId])

  return (
    <div className={'app' + (navCollapsed ? ' nav-collapsed' : '')} style={{ '--dir': dir } as CSSProperties}>
      {navCollapsed ? (
      // Replié : une barre étroite avec les initiales des projets.
      <aside className="projects rail">
        <div className="drag" />
        <button className="icon nav-toggle" title="Déplier le menu des projets" onClick={toggleNav}>
          <SidebarIcon />
        </button>
        {store.projects.map((p) => (
          <div
            key={p.id}
            className={'rail-item' + (p.id === projectId ? ' selected' : '')}
            title={p.name}
            onClick={() => {
              setProjectId(p.id)
              setView('sessions')
            }}
          >
            <span className="avatar">{p.name.slice(0, 2).toUpperCase()}</span>
            {openCountOf(p.id) > 0 && (
              <span
                className={'rail-open' + (waitingOf(p.id) ? ' waiting' : '')}
                title={waitingOf(p.id) ? `${waitingOf(p.id)} discussion(s) vous attendent` : `${openCountOf(p.id)} discussion(s) ouverte(s)`}
              />
            )}
          </div>
        ))}
        <button className="icon" title="Ajouter un projet" onClick={addProject}><PlusIcon /></button>
        <button className="icon nav-toggle rail-settings" title="Paramètres" onClick={() => setShowSettings(true)}>
          <SettingsIcon />
        </button>
      </aside>
      ) : (
      <aside className="projects">
        <div className="drag top-bar">
          <button className="icon nav-toggle" title="Replier le menu des projets" onClick={toggleNav}>
            <SidebarIcon />
          </button>
        </div>
        <div className="section-title">
          Projets
          <span style={{ display: 'flex', gap: 4 }}>
            <button className="icon" title="Ajouter un projet" onClick={addProject}><PlusIcon /></button>
          </span>
        </div>
        <div className="search">
          <input
            ref={searchRef}
            placeholder={shortcut('Rechercher partout (⌘F)', 'Rechercher (Ctrl+Maj+F)')}
            title="Rechercher dans toutes les discussions de tous les projets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
              if (e.key === 'Enter' && results[0]) revealSession(results[0].id)
            }}
          />
          {query && <button className="icon" title="Effacer" onClick={() => setQuery('')}><CloseIcon /></button>}
        </div>
        {q && (
          <div className="results">
            <div className="muted results-count">{results.length} résultat(s)</div>
            {results.map((s) => (
              <div
                key={s.id}
                className={'result' + (s.id === activeId ? ' selected' : '')}
                onClick={() => {
                  setProjectId(s.projectId)
                  openSession(s.id)
                }}
              >
                <ActivityDot state={shownState(s.id, activities)} />
                <div className="result-text">
                  <div className="result-title">{s.title}</div>
                  <div className="muted">
                    {store.projects.find((p) => p.id === s.projectId)?.name}
                    {running.has(s.id) && <> · <ActivityLabel state={shownState(s.id, activities)} /></>}
                  </div>
                  {contentHits.has(s.id) && (
                    <div className="result-excerpt muted">
                      {contentHits.get(s.id)!.before}
                      <mark>{contentHits.get(s.id)!.match}</mark>
                      {contentHits.get(s.id)!.after}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {!q && store.projects.map((p) => (
          <div
            key={p.id}
            className={'item' + (p.id === projectId ? ' selected' : '')}
            onClick={() => {
              setProjectId(p.id)
              setView('sessions')
            }}
          >
            <span className="avatar">{p.name.slice(0, 2).toUpperCase()}</span>
            <span className="name">{p.name}</span>
            {waitingOf(p.id) > 0 && (
              <span className="badge waiting" title="Discussions où Claude vous attend">{waitingOf(p.id)}</span>
            )}
            {openCountOf(p.id) > 0 && (
              <span className="open-count" title="Discussions ouvertes">
                <span className="open-dot" />
                {openCountOf(p.id)}
              </span>
            )}
            {countOf(p.id) > 0 && <span className="badge">{countOf(p.id)}</span>}
            <button
              className="x"
              title="Retirer"
              onClick={(e) => {
                e.stopPropagation()
                confirm(`Retirer « ${p.name} » ?`) && removeProject(p.id)
              }}
            >
              <CloseIcon />
            </button>
          </div>
        ))}
        <div className="projects-footer">
          <button className="icon nav-toggle" title="Paramètres" onClick={() => setShowSettings(true)}>
            <SettingsIcon />
          </button>
        </div>
      </aside>
      )}

      <aside className="sessions">
        <div className="drag" />
        <>
            {tabs}
            {view === 'agents' && <AgentFilesList groups={agentGroups} selected={agentFile} onSelect={setAgentFile} />}
            {view === 'plans' && <PlansList plans={plans} selected={planFile} onSelect={setPlanFile} />}
            {view === 'sessions' && !project && <div className="empty">Ajoutez ou sélectionnez un projet</div>}
            {view === 'sessions' && project && (
              <>
                <div className="toolbar">
                  <button
                    className={onlyOpen ? 'primary' : ''}
                    title="N'afficher que les discussions ouvertes (processus Claude actif)"
                    onClick={() => setOnlyOpen(!onlyOpen)}
                  >
                    Ouvertes ({openCountOf(projectId!)})
                  </button>
                  {isRepo && (
                    <button
                      className={project.autoWorktree ? 'primary' : ''}
                      title="Chaque nouvelle discussion démarre dans son propre worktree git (branche jarvis/…)"
                      onClick={() => update({ projects: store.projects.map((p) => (p.id === projectId ? { ...p, autoWorktree: !p.autoWorktree } : p)) })}
                    >
                      ⑂ Worktree auto
                    </button>
                  )}
                  <button
                    className={showArchived ? 'primary' : ''}
                    title="Discussions archivées (supprimées définitivement après 15 jours)"
                    onClick={() => setShowArchived(!showArchived)}
                  >
                    Archives{archivedHere.length > 0 && ` (${archivedHere.length})`}
                  </button>
                </div>
                {showArchived && archivedHere.length > 0 && (
                  <div className="toolbar archive-bar">
                    <button onClick={() => setPicked(picked.size === archivedHere.length ? new Set() : new Set(archivedHere.map((s) => s.id)))}>
                      {picked.size === archivedHere.length ? 'Aucune' : 'Toutes'}
                    </button>
                    {picked.size > 0 ? (
                      <>
                        <button onClick={() => restoreSessions([...picked])}>Restaurer ({picked.size})</button>
                        <button className="danger" onClick={() => deleteSessions([...picked])}>Supprimer ({picked.size})</button>
                      </>
                    ) : (
                      <button className="danger" title="Supprime définitivement toutes les archives de ce projet" onClick={() => deleteSessions(archivedHere.map((s) => s.id))}>
                        Tout vider
                      </button>
                    )}
                  </div>
                )}
                <AnimatedList key={`${projectId}:${showArchived}`} className="session-list">
                {!showArchived && (
                  <div className="new-session-row">
                    <div className={'item session new-session' + (creating ? ' busy' : '')} onClick={() => addSession()}>
                      {creating ? 'Création du worktree…' : project.autoWorktree && isRepo ? '+ Nouvelle discussion ⑂' : '+ Nouvelle discussion'}
                    </div>
                    {isRepo && (
                      <button
                        className="new-alt"
                        disabled={creating}
                        title={project.autoWorktree ? 'Nouvelle discussion dans le dépôt principal (sans worktree)' : 'Nouvelle discussion dans un nouveau worktree'}
                        onClick={() => addSession(!project.autoWorktree)}
                      >
                        {project.autoWorktree ? 'sans ⑂' : '+ ⑂'}
                      </button>
                    )}
                    {!isRepo && projectRepos.length > 0 && (
                      <select
                        className="new-alt"
                        value=""
                        disabled={creating}
                        title="Nouvelle discussion dans un worktree du dépôt choisi"
                        onChange={(e) => addSession(true, undefined, e.target.value)}
                      >
                        <option value="" disabled>+ ⑂</option>
                        {projectRepos.map((r) => <option key={r} value={r}>{r.split('/').pop()}</option>)}
                      </select>
                    )}
                  </div>
                )}
                {!showArchived && otherWts.length > 0 && (
                  <details className="other-wts">
                    <summary className="muted">Autres worktrees ({otherWts.length})</summary>
                    {otherWts.map((w) => (
                      <div
                        key={w.path}
                        className="other-wt"
                        title={`${w.path}\nCliquer pour ouvrir une discussion dans ce worktree`}
                        onClick={() =>
                          addSession(true, { path: w.path, branch: w.branch, base: w.base, ...(w.repo && { repo: w.repo }) })
                        }
                      >
                        <span className="wt-branch">{w.repo && `${w.repo.split('/').pop()} `}⑂ {w.branch}</span>
                        <span className="muted wt-path">{w.path.replace(/^\/Users\/[^/]+/, '~')}</span>
                      </div>
                    ))}
                  </details>
                )}
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className={'item session' + (s.id === activeId ? ' selected' : s.id === sideId ? ' beside' : '') + (s.archived ? ' archived' : '')}
                    onClick={() => openSession(s.id)}
                  >
                    {s.archived ? (
                      <input
                        type="checkbox"
                        aria-label={`Cocher ${s.title}`}
                        checked={picked.has(s.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => setPicked((p) => (p.has(s.id) ? new Set([...p].filter((x) => x !== s.id)) : new Set(p).add(s.id)))}
                      />
                    ) : (
                      <ActivityDot state={shownState(s.id, activities)} />
                    )}
                    <div className="title-wrap">
                    <span className="title">{s.title}</span>
                      <div className="ago">
                        {running.has(s.id) && <><ActivityLabel state={shownState(s.id, activities)} /> · </>}
                        {s.archived && s.archivedAt
                          ? `Supprimée dans ${Math.max(0, Math.ceil((s.archivedAt + 15 * 86400000 - now) / 86400000))} j`
                          : ago(lastActivity(s), now)}
                        {running.has(s.id) && statuses[s.id]?.context >= CONTEXT_ALERT && (
                          <span className={'ctx-alert' + contextLevel(statuses[s.id].context)} title="Part du contexte déjà utilisée par cette discussion">
                            {' · '}contexte {Math.round(statuses[s.id].context)} %
                          </span>
                        )}
                        {s.worktree && <WorktreeBadge wt={s.worktree} st={wtStatus[s.id]} />}
                        {ticketsOf(s).map((k) => (
                          <span key={k}>
                            {' · '}
                            <a
                              className="ticket-link"
                              title={ticketUrl(k) ? 'Ouvrir dans Jira (clic droit : choisir le navigateur)' : undefined}
                              href={ticketUrl(k)}
                              target="_blank"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {k}
                            </a>
                          </span>
                        ))}
                      </div>
                    </div>
                    {s.archived ? (
                      <>
                        <button
                          className="x restore"
                          title="Restaurer"
                          onClick={(e) => {
                            e.stopPropagation()
                            restoreSessions([s.id])
                          }}
                        >
                          <RestoreIcon />
                        </button>
                        <button
                          className="x"
                          title="Supprimer définitivement"
                          onClick={(e) => {
                            e.stopPropagation()
                            deleteSessions([s.id])
                          }}
                        >
                          <CloseIcon />
                        </button>
                      </>
                    ) : (
                      <>
                      {activeId && s.id !== activeId && s.id !== sideId && (
                        <button
                          className="x beside-btn"
                          title="Ouvrir à côté de la discussion affichée"
                          onClick={(e) => {
                            e.stopPropagation()
                            openBeside(s.id)
                          }}
                        >
                          <BesideIcon />
                        </button>
                      )}
                      {running.has(s.id) && (
                        <button
                          className="x close-session"
                          title="Fermer (arrête Claude, la discussion reste disponible)"
                          onClick={(e) => {
                            e.stopPropagation()
                            closeSession(s.id)
                          }}
                        >
                          <PowerIcon />
                        </button>
                      )}
                      <button
                        className="x"
                        title="Archiver (suppression définitive après 15 jours)"
                        onClick={(e) => {
                          e.stopPropagation()
                          archiveSession(s.id)
                        }}
                      >
                        <CloseIcon />
                      </button>
                      </>
                    )}
                  </div>
                ))}
                </AnimatedList>
              </>
            )}
        </>
      </aside>

      <main className={(split ? 'split' : '') + (panes.some((s) => tabsOf[s.id]) ? ' with-tabs' : '')}>
        {view === 'plans' && <PlanView key={planFile} file={planFile} />}
        {view === 'agents' && <AgentFileView path={agentFile} />}
        {view === 'schedules' && (
          <Schedules
            projects={store.projects}
            schedules={store.schedules}
            defaultProjectId={projectId}
            onChange={(next: Schedule[]) => update({ schedules: next })}
          />
        )}
        {opened.map((id) => (
          <Terminal
            key={`${id}:${gen[id] ?? 0}`}
            sessionId={id}
            theme={theme}
            palette={palette}
            active={panes.some((s) => s.id === id)}
            side={sideOf(id)}
            focused={split && id === activeId}
            tabs={!!tabsOf[id]}
            onFocus={() => id === sideId && focusSide()}
          />
        ))}
        {panes.map((s) => (
          <SessionPane
            key={s.id}
            session={s}
            side={sideOf(s.id)}
            isOpen={running.has(s.id)}
            activities={activities}
            status={statuses[s.id]}
            worktreeStatus={wtStatus[s.id]}
            changesShown={changesId === s.id && s.id === activeId}
            finding={findId === s.id}
            onFindClose={() => setFindId(null)}
            onFocus={() => s.id === sideId && focusSide()}
            onTabs={(shown) => setTabsOf((t) => (!!t[s.id] === shown ? t : { ...t, [s.id]: shown }))}
            onLeave={split ? () => leave(s.id) : undefined}
            onHideChanges={() => setChangesId(null)}
            onRevealWorktree={(path) => window.api.reveal(path)}
            onRemoveWorktree={() => confirm('Supprimer le dossier du worktree ? La branche est conservée et la discussion le recréera si vous la rouvrez.') && dropWorktree(s.id)}
            onChanges={() => setChangesId(changesId === s.id ? null : s.id)}
            onClose={() => closeSession(s.id)}
            onReopen={() => openSession(s.id)}
            onTitle={(title) => patchSession(s.id, { title, autoTitled: false })}
            onAddTickets={(raw) => addTickets(s.id, raw)}
            onRemoveTicket={(key) => setTickets(s.id, ticketsOf(s).filter((k) => k !== key))}
          />
        ))}
        <Presence show={view === 'sessions' && !!activeId && changesId === activeId}>
          {activeId && (
          <Changes
            key={activeId}
            session={store.sessions.find((x) => x.id === activeId)!}
            isOpen={running.has(activeId)}
            onClose={() => {
              setChangesId(null)
              terminals.get(activeId)?.focus()
            }}
          />
          )}
        </Presence>
        {previous.length > 0 && (
          <div className="reopen" role="status">
            <div>
              <strong>{previous.length > 1 ? `${previous.length} discussions étaient ouvertes` : 'Une discussion était ouverte'}</strong>
              <div className="muted">{previous.map((id) => store.sessions.find((s) => s.id === id)?.title).filter(Boolean).join(' · ')}</div>
            </div>
            <button
              onClick={() => {
                setPrevious([])
                window.api.forgetPrevious()
              }}
            >
              Non merci
            </button>
            <button className="primary" onClick={reopenPrevious}>Rouvrir</button>
          </div>
        )}
        {view === 'sessions' && !activeId && <div className="empty">Sélectionnez ou créez une discussion</div>}
      </main>
      <LimitsWidget />
      <Presence show={!!undo}>
        <div className="undo" role="status">
          {undo?.text}
          <button onClick={cancelLast}>Annuler</button>
        </div>
      </Presence>
      <Presence show={showSettings}>
        <Settings theme={themePref}
          onTheme={setThemePref}
          palette={palette}
          onPalette={setPalette}
          browser={browser}
          onBrowser={setBrowser}
          notifications={store.settings?.notifications !== false}
          onNotifications={(on) => update({ settings: { ...store.settings, notifications: on } })}
          onImportAll={importAll} onClose={() => setShowSettings(false)} />
      </Presence>
    </div>
  )
}
