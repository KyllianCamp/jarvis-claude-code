import { RUNNING, type Project, type Schedule } from '../../shared/types'

export function Schedules({
  projects,
  schedules,
  defaultProjectId,
  onChange
}: {
  projects: Project[]
  schedules: Schedule[]
  defaultProjectId: string | null
  onChange: (s: Schedule[]) => void
}) {
  const add = () => {
    const projectId = defaultProjectId ?? projects[0]?.id
    if (!projectId) return alert("Ajoutez d'abord un projet")
    onChange([
      ...schedules,
      {
        id: crypto.randomUUID(),
        projectId,
        name: 'Nouvelle tâche',
        prompt: '',
        kind: 'daily',
        everyMinutes: 60,
        dailyAt: '09:00',
        enabled: false
      }
    ])
  }
  const patch = (id: string, p: Partial<Schedule>) =>
    onChange(schedules.map((s) => (s.id === id ? { ...s, ...p } : s)))

  return (
    <div className="schedules">
      <h2>
        Tâches planifiées <button onClick={add}>+ Ajouter</button>
      </h2>
      {schedules.length === 0 && <div className="muted">Aucune tâche planifiée</div>}
      {schedules.map((s) => (
        <div key={s.id} className="card">
          <div className="row">
            <input value={s.name} onChange={(e) => patch(s.id, { name: e.target.value })} />
            <select value={s.projectId} onChange={(e) => patch(s.id, { projectId: e.target.value })}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <label>
              <input type="checkbox" checked={s.enabled} onChange={(e) => patch(s.id, { enabled: e.target.checked })} />
              Activée
            </label>
            <button disabled={s.lastOutput === RUNNING} onClick={() => window.api.runSchedule(s.id)}>Lancer maintenant</button>
            <button onClick={() => onChange(schedules.filter((x) => x.id !== s.id))}>Supprimer</button>
          </div>
          <textarea
            placeholder="Prompt envoyé à claude -p"
            value={s.prompt}
            onChange={(e) => patch(s.id, { prompt: e.target.value })}
          />
          <div className="row">
            <select value={s.kind} onChange={(e) => patch(s.id, { kind: e.target.value as Schedule['kind'] })}>
              <option value="daily">Chaque jour à</option>
              <option value="interval">Toutes les N minutes</option>
            </select>
            {s.kind === 'daily' ? (
              <input type="time" value={s.dailyAt} onChange={(e) => patch(s.id, { dailyAt: e.target.value })} />
            ) : (
              <input
                type="number"
                min={1}
                value={s.everyMinutes}
                onChange={(e) => patch(s.id, { everyMinutes: Math.max(1, Number(e.target.value)) })}
              />
            )}
            {s.lastRun && <span className="muted">Dernier lancement : {new Date(s.lastRun).toLocaleString('fr-FR')}</span>}
          </div>
          {s.lastOutput && <pre>{s.lastOutput}</pre>}
        </div>
      ))}
    </div>
  )
}
