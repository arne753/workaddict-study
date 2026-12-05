import type { Role } from '../../domain/types'
import { useI18n } from '../../i18n'

export function RoleBadge({ role, owner }: { role: Role; owner?: boolean }) {
  const { t } = useI18n()
  const label = owner || role === 'leader' ? 'leader' : 'worker'
  return (
    <span className={`chip role-chip role-${label}`}>
      {owner ? `${t('roles.owner')} · ` : ''}
      {t(`roles.${label}`)}
    </span>
  )
}
