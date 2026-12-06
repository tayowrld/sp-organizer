import { BlobSource, BufferTarget, Conversion, Input, MATROSKA, MP4, Output, QTFF, Quality, WEBM, WebMOutputFormat } from 'mediabunny'
import { dataUrl } from './photo'

export async function readVideo(file: File, progress: (percent: number) => void) {
  const input = new Input({ formats: [MP4, QTFF, WEBM, MATROSKA], source: new BlobSource(file) })
  try {
    if (!await input.canRead()) throw new Error('Не удалось открыть видео. Выберите файл MP4, MOV или WebM.')
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видеодорожки')
    const duration = await input.computeDuration()
    if (!(duration > 0 && duration <= 60.025 && await track.computeDuration() <= 60.0005)) throw new Error('Выберите видео длительностью до одной минуты')
    const width = await track.getDisplayWidth()
    const height = await track.getDisplayHeight()
    const scale = Math.min(1, 720 / Math.max(width, height))
    const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() })
    const conversion = await Conversion.init({
      input, output, tracks: 'primary', trim: { start: 0, end: Math.min(59.98, duration) },
      video: { width: Math.max(2, 2 * Math.round(width * scale / 2)), frameRate: 20, quality: new Quality({ bitrate: 340000 }), forceTranscode: true },
      audio: { codec: 'opus', numberOfChannels: 1, quality: new Quality({ bitrate: 32000 }), forceTranscode: true },
      tags: {},
    })
    if (!conversion.isValid || conversion.discardedTracks.length) throw new Error('Этот браузер не может сжать выбранное видео в WebM')
    conversion.onProgress = fraction => progress(Math.round(fraction * 100))
    await conversion.execute()
    const buffer = output.target.buffer
    if (!buffer || buffer.byteLength > 4 * 1024 * 1024) throw new Error('Не удалось сжать видео до 4 МБ. Выберите более короткий ролик.')
    return dataUrl(new Blob([buffer], { type: 'video/webm' }))
  } finally { input.dispose() }
}
