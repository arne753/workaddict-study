import { Modal } from '../../components/Modal'
import { useI18n } from '../../i18n'

export function BrowserResetDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  return (
    <Modal title={t('profiles.browserResetTitle')} onClose={onClose}>
      <p>{t('profiles.browserResetIntro')}</p>
      <ol className="stack">
        <li>{t('profiles.browserResetCloseTabs', { origin: window.location.origin })}</li>
        <li>{t('profiles.browserResetClear')}</li>
        <li>{t('profiles.browserResetReopen')}</li>
      </ol>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>
      </div>
    </Modal>
  )
}
