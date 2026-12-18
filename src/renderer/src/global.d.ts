import type { Api } from '../../preload'
declare global {
  interface ImportMetaEnv {
    readonly JARVIS_JIRA_URL?: string
    readonly JARVIS_TICKET_EXAMPLE?: string
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv
  }
  interface Window {
    api: Api
  }
}
