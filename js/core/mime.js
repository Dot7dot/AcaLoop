// Pick a MediaRecorder mimeType. Video prefers mp4 (H.264/AAC, plays everywhere and saves to the iPhone camera roll) whenever supported
// (Safari, Chrome 126+); otherwise webm. Audio-only takes keep webm first outside Safari.
export function isSafari(ua = '') {
  return /safari/i.test(ua) && !/chrome|chromium|crios|fxios|android|edg/i.test(ua);
}

export function pickMime(kind, isSupported, ua = '') {
  const webmV = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mp4V = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  const webmA = ['audio/webm;codecs=opus', 'audio/webm'];
  const mp4A = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
  const safari = isSafari(ua);
  const list = kind === 'av'
    ? [...mp4V, ...webmV]
    : (safari ? [...mp4A, ...webmA] : [...webmA, ...mp4A]);
  for (const m of list) if (isSupported(m)) return m;
  return '';
}

export function extForMime(m = '') {
  if (m.includes('mp4')) return m.startsWith('audio') ? 'm4a' : 'mp4';
  if (m.includes('webm')) return 'webm';
  return 'bin';
}
