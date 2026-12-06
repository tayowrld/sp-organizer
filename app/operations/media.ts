import { maxPhotos, maxVideos } from '../components/MediaAttachments/limits'

export const responseMediaKinds = ['complete', 'problem', 'approve', 'reject']
export const mediaKinds = ['create', 'initiative', 'edit', ...responseMediaKinds]

export type TaskMedia = { mime: 'image/webp' | 'video/webm'; bytes: Buffer }

export function webp(bytes: Buffer) {
  return bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) + 8 === bytes.length && bytes.toString('ascii', 8, 12) === 'WEBP' && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))
}

export async function parseMedia(value: unknown): Promise<TaskMedia[]> {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > maxPhotos + maxVideos) throw new Error('Можно прикрепить до трёх фото и одного видео')
  const files: TaskMedia[] = []
  for (const item of value) {
    const match = typeof item === 'string' && /^data:(image\/webp|video\/webm);base64,([A-Za-z0-9+/]+=*)$/.exec(item)
    if (!match) throw new Error('Допустимы только сжатые файлы WebP и WebM')
    const bytes = Buffer.from(match[2], 'base64')
    if (match[1] === 'image/webp') {
      if (!webp(bytes) || bytes.length > 384 * 1024) throw new Error('Недопустимый файл WebP')
      files.push({ mime: 'image/webp', bytes })
    } else {
      if (bytes.length > 4 * 1024 * 1024) throw new Error('Видео превышает 4 МБ')
      const { BufferSource, Input, WEBM } = await import('mediabunny')
      const input = new Input({ formats: [WEBM], source: new BufferSource(bytes) })
      try {
        const video = await input.getPrimaryVideoTrack()
        const duration = await input.computeDuration()
        if (!video || !(duration > 0 && duration <= 60)) throw new Error()
      } catch { throw new Error('Требуется видео WebM длительностью до одной минуты') }
      finally { input.dispose() }
      files.push({ mime: 'video/webm', bytes })
    }
  }
  return files
}
