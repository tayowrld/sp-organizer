import Image from 'next/image'

export type MediaLink = { url: string; video: boolean }

export default function MediaGallery({ files, label }: { files: MediaLink[]; label: string }) {
  if (!files.length) return null
  return <div className='task-media' aria-label={label}>{files.map((file, index) => file.video
    ? <video key={file.url} src={file.url} controls playsInline preload='metadata' aria-label={`${label} · видео`} />
    : <a key={file.url} href={file.url} target='_blank' rel='noreferrer'><Image unoptimized width={84} height={84} src={file.url} loading='lazy' alt={`${label} · фото ${index + 1}`} /></a>)}</div>
}
