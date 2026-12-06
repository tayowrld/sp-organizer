'use client'

import { CheckCircle2, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'

export type ToastMessage = { message: string; tone?: 'success' | 'error' }

export default function Toast({ value, onDismiss, children }: { value: ToastMessage | null; onDismiss: (value: null) => void; children?: ReactNode }) {
  useEffect(() => {
    if (!value || value.tone === 'error') return
    const timer = setTimeout(() => onDismiss(null), value.tone === 'success' ? 2400 : 4500)
    return () => clearTimeout(timer)
  }, [value, onDismiss])
  if (!value) return null
  return <div className='work-toast' data-tone={value.tone} role={value.tone === 'error' ? 'alert' : 'status'}>
    {value.tone === 'success' && <CheckCircle2 size={18} aria-hidden='true' />}
    <span>{value.message}</span>
    {value.tone !== 'success' && <>{children}<button type='button' className='icon-button' aria-label='Закрыть сообщение' onClick={() => onDismiss(null)}><X size={17} /></button></>}
  </div>
}
