'use client'

import Image from 'next/image'
import { Camera, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { maxPhotos, maxVideos } from './limits'
import CameraCapture from './CameraCapture'

function CapturePreview({ file, onRemove }: { file: File; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(file), [file])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  return <div className='media-selection'>
    {file.type.startsWith('video/') ? <video src={url} controls playsInline aria-label='Записанное видео' /> : <Image unoptimized width={80} height={72} src={url} alt='Снимок с камеры' />}
    <button type='button' className='icon-button' aria-label='Убрать вложение' onClick={onRemove}><X size={15} /></button>
  </div>
}

export default function MediaAttachments({ photos = maxPhotos, videos = maxVideos, onChange }: { photos?: number; videos?: number; onChange?: () => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [mode, setMode] = useState<'photo' | 'video' | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const form = root.current?.closest('form')
    const append = (event: FormDataEvent) => files.forEach(file => event.formData.append('media', file))
    const reset = () => { setFiles([]); setMode(null) }
    form?.addEventListener('formdata', append)
    form?.addEventListener('reset', reset)
    return () => {
      form?.removeEventListener('formdata', append)
      form?.removeEventListener('reset', reset)
    }
  }, [files, photos, videos])
  if (!photos && !videos) return null
  return <div className='media-fields create-full' ref={root}>
    <div className='work-actions'>
      {files.filter(file => file.type.startsWith('image/')).length < photos && <button type='button' className='secondary' onClick={() => setMode('photo')}><Camera size={16} />Снять фото</button>}
      {files.filter(file => file.type.startsWith('video/')).length < videos && <button type='button' className='secondary' onClick={() => setMode('video')}><Video size={16} />Записать видео</button>}
    </div>
    <small>Фото — до {photos} · видео — до {videos}, до 1 минуты</small>
    {files.map((file, index) => <CapturePreview key={file.lastModified + '-' + index} file={file} onRemove={() => { setFiles(files.filter((_, n) => n !== index)); onChange?.() }} />)}
    {mode && <CameraCapture mode={mode} onClose={() => setMode(null)} onCapture={file => { setFiles(current => [...current, file]); setMode(null); onChange?.() }} />}
  </div>
}
