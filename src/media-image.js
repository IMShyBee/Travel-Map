export class InvalidImageError extends Error {}

export function readImageBytes(blob) {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('无法读取本机图片'));
    reader.onabort = () => reject(new Error('已中断读取本机图片'));
    reader.readAsArrayBuffer(blob);
  });
}

export async function normalizeImage(blob) {
  if (!blob?.size) throw new InvalidImageError('图片为空');
  const bytes = new Uint8Array(await readImageBytes(blob.slice(0, 64)));
  const text = String.fromCharCode(...bytes);
  let type;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) type = 'image/jpeg';
  else if (text.startsWith('\x89PNG\r\n\x1a\n')) type = 'image/png';
  else if (/^GIF8[79]a/.test(text)) type = 'image/gif';
  else if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') type = 'image/webp';
  else if (text.slice(4, 8) === 'ftyp' && /avif|avis/.test(text.slice(8))) type = 'image/avif';
  if (!type) throw new InvalidImageError('图片格式不受支持或内容已损坏；请使用 JPG 或 PNG');
  return blob.type === type ? blob : blob.slice(0, blob.size, type);
}
