import type { Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { useToast } from '../../components/Toasts'
import { useSessionData } from '../auth/AuthContext'
import { useAccess, useUpdateWorkspace, useWorkspace } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'

export function useStudyManagement(options?: { optimistic?: boolean }) {
  const { t } = useI18n()
  const { adapter } = useSessionData()
  const access = useAccess()
  const workspace = useWorkspace()
  const toast = useToast()
  const onError = useErrorToast()
  const update = useUpdateWorkspace(options)
  const canManage = !adapter.readOnly && access.can('manageWorkspace')
  const save = async (fn: (workspace: Workspace) => Workspace, summary: string, strict?: boolean) => {
    try {
      await update.mutateAsync({ fn, summary, strict })
      toast.info(t(strict ? 'projectAdmin.saved' : 'study.saved'))
      return true
    } catch (error) {
      onError(error)
      return false
    }
  }
  return { access, canManage, workspace, save, busy: update.isPending }
}
