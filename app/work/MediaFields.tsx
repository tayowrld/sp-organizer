'use client'

import { Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export default function MediaFields({ photos = 3, videos = 1 }: { photos?: number; videos?: number }) {
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const form = picker.current?.form
    const append = (event: FormDataEvent) => files.forEach(file => event.formData.append('media_file', file))
    form?.addEventListener('formdata', append)
    return () => form?.removeEventListener('formdata', append)
  }, [files])
  if (!photos && !videos) return null
  return <div className='media-fields create-full'>
    <button type='button' className='secondary' onClick={() => picker.current?.click()}><Paperclip size={16} />Прикрепить файлы</button>
    <small>Фото — до {photos} · видео — до {videos}, до 1 минуты</small>
    <input type='file' ref={picker} hidden multiple accept={[photos && 'image/*', videos && 'video/*'].filter(Boolean).join(',')} onChange={event => {
      const next = [...files, ...Array.from(event.currentTarget.files || [])]
      event.currentTarget.value = ''
      const clips = next.filter(file => file.type.startsWith('video/')).length
      if (clips > videos || next.length - clips > photos) { setError('Превышено доступное количество фото или видео'); return }
      setError('')
      setFiles(next)
    }} />
    {files.map((file, index) => <div className='media-selection' key={index}><span>{file.name}</span><button type='button' className='icon-button' aria-label={`Убрать ${file.name}`} onClick={() => { setFiles(files.filter((_, n) => n !== index)); setError('') }}><X size={15} /></button></div>)}
    {error && <span className='form-error' role='alert'>{error}</span>}
  </div>
}
