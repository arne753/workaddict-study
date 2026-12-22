import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { FrameGuard } from './app/FrameGuard'
import { appQueryClient } from './app/queryClient'
import { SessionQueries } from './app/SessionQueries'
import { ConfirmProvider } from './components/Modal'
import { ToastProvider } from './components/Toasts'
import { AuthProvider } from './features/auth/AuthContext'
import { initPresence } from './features/tracker/presence'
import './i18n'
import './styles/global.css'
import './styles/help.css'
import './styles/study.css'
import { applyTheme } from './theme'
import { applyThemeFamily } from './themeFamilies'
import { initFirstVersion } from './features/help/newFeatures'
import { takeGitHubCallback } from './features/auth/githubSignIn'

// The deferred entry can run before the stylesheet reports a load failure.
const stylesheet = document.querySelector<HTMLLinkElement>('link[data-entry-resource]')
if (stylesheet && !stylesheet.hasAttribute('data-entry-styled')) {
  stylesheet.addEventListener('load', startApp, { once: true })
} else {
  startApp()
}

function startApp() {
  if (document.documentElement.hasAttribute('data-entry-recovering')) return
  window.dispatchEvent(new Event('workaddict:startup'))
  // Before the router: a return from GitHub carries `?code=…&state=…`, which must leave the address.
  takeGitHubCallback()
  applyTheme()
  applyThemeFamily()
  initFirstVersion()
  void initPresence()

  // TanStack Query v5 only reacts to `visibilitychange`, which never fires when switching between
  // two visible windows (e.g. two browsers side by side). Also treat window focus as "refocused",
  // so data changed on another device shows up as soon as the user clicks into this window.
  focusManager.setEventListener((handleFocus) => {
    const onChange = () => handleFocus()
    window.addEventListener('visibilitychange', onChange)
    window.addEventListener('focus', onChange)
    return () => {
      window.removeEventListener('visibilitychange', onChange)
      window.removeEventListener('focus', onChange)
    }
  })

  const queryClient = appQueryClient()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <FrameGuard>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <ConfirmProvider>
              <AuthProvider>
                <SessionQueries><App /></SessionQueries>
              </AuthProvider>
            </ConfirmProvider>
          </ToastProvider>
        </QueryClientProvider>
      </FrameGuard>
    </StrictMode>,
  )
}
