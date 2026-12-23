import type { ReactNode } from 'react'

const icon = (children: ReactNode) => () => (
  <svg className="icon-svg" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)

export const SidebarIcon = icon(<><rect x="1.7" y="2.7" width="12.600" height="10.600" rx="2.600" /><path d="M6.200 2.700v10.600" /></>)
export const PlusIcon = icon(<path d="M8 3v10M3 8h10" />)
export const CloseIcon = icon(<path d="M4 4l8 8M12 4l-8 8" />)
export const PowerIcon = icon(<><path d="M8 1.800v5.700" /><path d="M11.600 4.200a5.300 5.300 0 1 1-7.200 0" /></>)
export const RestoreIcon = icon(<><path d="M2.500 6.500h7a3.500 3.500 0 0 1 0 7H6" /><path d="M5.500 3.500l-3 3 3 3" /></>)
export const SettingsIcon = icon(<><path d="M2 4.700h6.500M12.500 4.700H14M2 11.300h1.500M7.500 11.300H14" /><circle cx="10.500" cy="4.700" r="1.900" /><circle cx="5.500" cy="11.300" r="1.900" /></>)
export const BesideIcon = icon(<><rect x="1.700" y="2.700" width="12.600" height="10.600" rx="2.600" /><path d="M8 2.700v10.600" /></>)
