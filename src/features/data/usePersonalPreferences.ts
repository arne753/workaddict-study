import { useQuery } from '@tanstack/react-query'
import { useSessionData } from '../auth/AuthContext'
import { keys } from './hooks'

export function usePersonalPreferences({ enabled = true, refetchOnMount = true, refetchOnWindowFocus = true }: {
  enabled?: boolean; refetchOnMount?: boolean | 'always'; refetchOnWindowFocus?: boolean | 'always'
} = {}) {
  const { adapter, session, user } = useSessionData()
  const workspace = session.mode === 'github' ? ['github', session.repo.toLowerCase(), session.branch] : ['demo']
  const key = [...keys.personalPreferences, ...workspace, user.login.toLowerCase()]
  const preferences = useQuery({
    queryKey: key,
    queryFn: () => adapter.getPersonalPreferences(),
    enabled,
    staleTime: 30_000,
    refetchOnMount,
    refetchOnWindowFocus,
    retry: false,
  })
  return { key, preferences }
}
