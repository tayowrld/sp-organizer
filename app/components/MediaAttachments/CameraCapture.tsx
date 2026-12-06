'use client'

import { useEffect, useRef, useState } from 'react'

type Props = { mode: 'photo' | 'video'; onCapture: (file: File) => void; onClose: () => void }

export default function CameraCapture({ mode, onCapture, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLVideoElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [ready, setReady] = useState(false)
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const filming = mode === 'video'

  useEffect(() => {
    let closed = false
    let stream: MediaStream | undefined
    const modal = dialog.current!
    const video = preview.current!
    modal.showModal()
    async function open() {
      if (!navigator.mediaDevices?.getUserMedia || filming && typeof MediaRecorder === 'undefined') {
        setError('Съёмка недоступна. Откройте приложение по HTTPS в браузере с поддержкой камеры.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: filming,
        })
        if (closed) { stream.getTracks().forEach(track => track.stop()); return }
        video.srcObject = stream
        await video.play()
      } catch {
        stream?.getTracks().forEach(track => track.stop())
        if (!closed) setError(filming ? 'Проверьте доступ к камере и микрофону в браузере.' : 'Проверьте доступ к камере в браузере.')
      }
    }
    void open()
    return () => {
      closed = true
      clearTimeout(timer.current)
      const active = recorder.current
      if (active) {
        active.onstop = null
        if (active.state !== 'inactive') active.stop()
      }
      stream?.getTracks().forEach(track => track.stop())
      video.srcObject = null
      modal.close()
    }
  }, [filming])

  async function capture() {
    const video = preview.current
    if (!video?.videoWidth || !video.videoHeight || !video.srcObject) return
    if (!filming) {
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d')
      if (!context) { setError('Не удалось сделать снимок'); return }
      context.drawImage(video, 0, 0)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .9))
      if (blob && dialog.current?.open) onCapture(new File([blob], 'Снимок.jpg', { type: blob.type }))
      else setError('Не удалось сделать снимок')
      return
    }
    if (recorder.current?.state === 'recording') { recorder.current.stop(); return }
    try {
      const active = new MediaRecorder(video.srcObject as MediaStream)
      const chunks: Blob[] = []
      active.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      active.onerror = () => { active.onstop = null; clearTimeout(timer.current); setRecording(false); setError('Не удалось записать видео') }
      active.onstop = () => {
        clearTimeout(timer.current)
        setRecording(false)
        if (!chunks.length) { setError('Запись пуста. Повторите съёмку.'); return }
        onCapture(new File(chunks, 'Видеозапись', { type: active.mimeType || chunks[0].type }))
      }
      recorder.current = active
      active.start()
      setRecording(true)
      timer.current = setTimeout(() => { if (active.state === 'recording') active.stop() }, 60000)
    } catch { setError('Не удалось начать запись видео') }
  }

  return <dialog ref={dialog} className='camera-dialog' aria-label={filming ? 'Запись видео' : 'Съёмка фото'} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }} onCancel={event => { event.preventDefault(); onClose() }}>
    <video ref={preview} autoPlay muted playsInline onLoadedData={() => setReady(true)} />
    {error && <p className='form-error' role='alert'>{error}</p>}
    <div className='work-actions'><button type='button' disabled={!ready || Boolean(error)} onClick={() => void capture()}>{filming ? recording ? 'Завершить запись' : 'Начать запись' : 'Сделать снимок'}</button>
      <button type='button' className='secondary' onClick={onClose}>Отмена</button></div>
  </dialog>
}
