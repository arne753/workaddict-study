import type { StudyGroup } from '../../domain/types'
import { useI18n } from '../../i18n'

export function GroupLabels({ groups }: { groups: StudyGroup[] }) {
  const { t } = useI18n()
  return groups.length ? (
    <div className="row wrap study-group-labels">
      {groups.map((group) => (
        <span className="chip" key={group.id}>
          {group.name}
        </span>
      ))}
    </div>
  ) : (
    <span className="small muted">{t('study.noGroup')}</span>
  )
}

export function GroupChoices({
  groups,
  value,
  onChange,
}: {
  groups: StudyGroup[]
  value: string[]
  onChange: (value: string[]) => void
}) {
  const { t } = useI18n()
  return (
    <fieldset className="study-choices">
      <legend>{t('study.groups')}</legend>
      {groups.length === 0 && <span className="small muted">{t('study.createGroupFirst')}</span>}
      {groups.map((group) => (
        <label className="checkbox" key={group.id}>
          <input
            type="checkbox"
            checked={value.includes(group.id)}
            onChange={(event) =>
              onChange(
                event.target.checked ? [...value, group.id] : value.filter((id) => id !== group.id),
              )
            }
          />
          {group.name}
        </label>
      ))}
    </fieldset>
  )
}
