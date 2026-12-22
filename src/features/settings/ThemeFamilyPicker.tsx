import { Icon } from '../../components/Icon'
import { useI18n } from '../../i18n'
import { selectThemeFamily, themeFamilies, useThemeFamily } from '../../themeFamilies'

export function ThemeFamilyPicker() {
  const { t } = useI18n()
  const current = useThemeFamily()
  return (
    <fieldset className="theme-picker">
      <legend>{t('settings.themeFamilies')}</legend>
      <div className="theme-options">
        {themeFamilies.map(({ id, name }) => (
          <label className="theme-option" key={id}>
            <input
              className="visually-hidden"
              name="theme-family"
              type="radio"
              checked={id === current}
              onChange={() => selectThemeFamily(id)}
            />
            <span className="theme-sample" data-theme-family={id} aria-hidden="true">
              <span className="theme-sample-rail" />
              <span className="theme-sample-body">
                <span className="theme-sample-title" />
                <span className="theme-sample-row" />
                <span className="theme-sample-row" />
              </span>
            </span>
            <span className="theme-option-name">
              {name}
              {id === current && <Icon name="check" size={14} />}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
