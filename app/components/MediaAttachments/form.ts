import { readPhoto } from './photo'
import { readVideo } from './video'

function capturedFiles(form: FormData) {
  return form.getAll('media').filter((file): file is File => file instanceof File && file.size > 0)
}

export function hasCapturedPhoto(form: FormData) {
  return capturedFiles(form).some(file => file.type.startsWith('image/'))
}

export async function attachmentFields(form: FormData, progress: (message: string) => void) {
  const files = capturedFiles(form)
  if (!files.length) return {}
  const media: string[] = []
  for (const file of files) {
    if (file.type.startsWith('video/')) {
      progress('Подготовка видео…')
      media.push(await readVideo(file, percent => progress(`Сжатие видео · ${percent}%`)))
    } else {
      progress('Сжатие фотографии…')
      media.push(await readPhoto(file))
    }
  }
  return { media }
}
