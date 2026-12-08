export const coverImageLimit = 240_000;
export const isCoverImage = (value) => typeof value === 'string' && value.length <= coverImageLimit && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

export async function prepareCover(file) {
  if (!/^image\/(jpeg|png|webp|avif|gif)$/.test(file.type) || file.size > 15 * 1024 * 1024) throw new Error('请选择 15 MB 以内的 JPG、PNG、WebP、AVIF 或 GIF 图片。');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#31463c';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [.82, .62, .42]) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (isCoverImage(encoded)) return encoded;
    }
    throw new Error('封面压缩后仍然太大，请换一张图片。');
  } finally { URL.revokeObjectURL(url); }
}
