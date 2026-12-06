import { lazyWithReload } from './lazyPage'

export const StatsPage = lazyWithReload(() => import('../features/stats/StatsPage'))
export const CalendarPage = lazyWithReload(() => import('../features/calendar/CalendarPage'))
export const ProjectsPage = lazyWithReload(() => import('../features/workgroups/ProjectsPage'))
export const PeoplePage = lazyWithReload(() => import('../features/workgroups/PeoplePage'))
export const SettingsPage = lazyWithReload(() => import('../features/settings/SettingsPage'))

const pages = new Map([
  ['/stats', StatsPage], ['/calendar', CalendarPage], ['/projects', ProjectsPage],
  ['/people', PeoplePage], ['/settings', SettingsPage],
])

export const preloadWorkspacePage = (path: string) => pages.get(path)?.preload()
