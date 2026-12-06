export async function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('Не удалось прочитать вложение'))
    reader.readAsDataURL(blob)
  })
}

export async function readPhoto(file: Blob) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Исходная фотография должна быть меньше 20 МБ')
  const source = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = source
    await image.decode().catch(() => { throw new Error('Не удалось открыть фотографию. Выберите другое изображение.') })
    const canvas = document.createElement('canvas')
    for (const maximum of [1280, 960, 720]) {
      const scale = Math.min(1, maximum / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Браузер не смог обработать фотографию')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      let blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', .52))
      if (blob?.type !== 'image/webp') {
        const { default: encode } = await import('@jsquash/webp/encode.js')
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        blob = new Blob([await encode(pixels, { quality: 52, method: 6 })], { type: 'image/webp' })
      }
      if (blob.size <= 384 * 1024) return dataUrl(blob)
    }
    throw new Error('Не удалось уменьшить размер фотографии')
  } finally { URL.revokeObjectURL(source) }
}
