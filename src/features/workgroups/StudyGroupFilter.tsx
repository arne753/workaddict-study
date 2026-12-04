import type { StudyGroup } from '../../domain/types'
import { useI18n } from '../../i18n'

export function StudyGroupFilter({
  groups,
  value,
  onChange,
}: {
  groups: StudyGroup[]
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  return (
    groups.length > 0 && (
      <label className="field">
        <span>{t('study.group')}</span>
        <select
          className="input"
          value={groups.some((group) => group.id === value) ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{t('study.allGroups')}</option>
          {groups.map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </select>
      </label>
    )
  )
}
