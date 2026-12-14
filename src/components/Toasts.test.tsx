import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ToastProvider, useToast } from './Toasts'

describe('ToastProvider', () => {
  afterEach(() => vi.useRealTimers())

  it('cancels auto-dismissal and ignores late notifications after unmount', () => {
    vi.useFakeTimers()
    let reportLater = () => {}
    function Notify() {
      const toast = useToast()
      return <button type="button" onClick={() => {
        toast.error('The browser refused to remove the vault.')
        reportLater = () => toast.error('A delayed operation failed.')
      }}>Notify</button>
    }

    const { unmount } = render(<ToastProvider><Notify /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Notify' }))
    expect(screen.getByRole('status')).toHaveTextContent('The browser refused to remove the vault.')
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
    reportLater()
    expect(vi.getTimerCount()).toBe(0)
  })
})
