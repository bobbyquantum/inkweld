/** File extensions of the types the media library holds, without the dot. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/epub+zip': 'epub',
  'application/zip': 'zip',
  'text/html': 'html',
  'text/markdown': 'md',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

/** The file extension of a media type, or `bin` for one we don't know. */
export function mediaExtension(mimeType: string): string {
  // A stored type may carry parameters, such as `text/markdown;charset=utf-8`.
  return EXTENSIONS[mimeType.split(';')[0].trim().toLowerCase()] ?? 'bin';
}
