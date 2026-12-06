import { useI18n } from '../../i18n'

export function DescriptionStatus({ saving, error }: { saving: boolean; error?: string }) {
  const { t } = useI18n()
  if (error) return <span className="small form-error" role="alert">{error} {t('study.descriptionRetry')}</span>
  if (saving) return <span className="small muted" role="status">{t('study.descriptionSaving')}</span>
  return null
}
