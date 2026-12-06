import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { reportError } from '../features/auth/authEvents'
import { isStorageError } from '../storage'

export function appQueryClient(onError: (error: unknown) => void = (error) => reportError(error)) {
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        staleTime: 20_000,
        retry: (count, error) => count < 2 && !isStorageError(error, 'auth') && !isStorageError(error, 'rateLimit'),
      },
      mutations: { retry: false },
    },
  })
}
