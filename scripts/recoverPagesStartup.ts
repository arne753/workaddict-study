export const startup = `// Runs in the built HTML before the module graph loads.
(() => {
  const base = new URL('./', location.href)
  const recovery = new URL('app-recovery.html', base)
  // Some static hosts serve .html pages at their extensionless address.
  const recovering = location.pathname === recovery.pathname || location.pathname === recovery.pathname.slice(0, -5)

  if (recovering) {
    // The original address travels in the fragment so it is never sent in the recovery request.
    let original = new URL(location.search + location.hash, base)
    try {
      const candidate = new URL(decodeURIComponent(location.hash.slice(1)), base)
      if (location.hash && candidate.origin === base.origin &&
          (candidate.pathname === base.pathname || candidate.pathname === base.pathname + 'index.html')) {
        original = candidate
      }
    } catch {
      // A direct visit with an invalid fragment can still open the default app address.
    }
    history.replaceState(history.state, '', original)
  }

  function showFailure() {
    const message = document.getElementById('startup-failure')
    if (!message) return
    message.querySelector('button').addEventListener('click', () => location.reload())
    message.hidden = false
  }

  function onError(event) {
    const element = event.target
    if (!(element instanceof HTMLElement) || !element.hasAttribute('data-entry-resource')) return
    stopWatching()
    document.documentElement.setAttribute('data-entry-recovering', '')
    if (recovering) {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', showFailure, { once: true })
      } else {
        showFailure()
      }
      return
    }

    recovery.searchParams.set('retry', Date.now().toString(36))
    recovery.hash = encodeURIComponent(location.pathname + location.search + location.hash)
    location.replace(recovery)
  }

  function onLoad(event) {
    const element = event.target
    if (element instanceof HTMLLinkElement && element.hasAttribute('data-entry-resource')) {
      element.setAttribute('data-entry-styled', '')
    }
  }

  function stopWatching() {
    document.removeEventListener('load', onLoad, true)
    removeEventListener('error', onError, true)
  }

  document.addEventListener('load', onLoad, true)
  addEventListener('error', onError, true)
  addEventListener('workaddict:startup', stopWatching, { once: true })
  addEventListener('load', stopWatching, { once: true })
})()
`
