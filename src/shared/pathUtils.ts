/**
 * OS を問わずローカルファイルパスを扱うためのユーティリティ。
 * main（Node.js）と renderer / control（ブラウザ環境）の両方から使うため、どちらかにしかない API には依存しない。
 */

/** Windows のドライブレター付き絶対パス（C:\foo, C:/foo） */
const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:[\\/]/;
/** Windows の UNC パス（\\server\share\foo, //server/share/foo） */
const UNC_PATH = /^(\\\\|\/\/)[^\\/]/;

/**
 * ローカルファイルシステムの絶対パスかどうかを判定する。
 * - POSIX: `/Users/me/face.png`
 * - Windows ドライブレター: `C:\Users\me\face.png` / `C:/Users/me/face.png`
 * - Windows UNC: `\\server\share\face.png`
 */
export function isLocalAbsolutePath(path: string): boolean {
  return path.startsWith('/') || WINDOWS_DRIVE_PATH.test(path) || UNC_PATH.test(path);
}

/**
 * ローカルファイルの絶対パスを file:// URL に変換する。
 * Windows パスはバックスラッシュを `/` に置き換え、
 * ドライブレター付きは `file:///C:/...`、UNC は `file://server/share/...` にする。
 */
export function toFileUrl(path: string): string {
  if (WINDOWS_DRIVE_PATH.test(path)) {
    return `file:///${path.replace(/\\/g, '/')}`;
  }
  if (UNC_PATH.test(path)) {
    return `file:${path.replace(/\\/g, '/')}`;
  }
  return `file://${path}`;
}

/**
 * ローカルファイルのパスを、プレビューサーバーの画像 API（/api/image）の URL に変換する。
 * パスは UTF-8 のバイト列を base64 にして渡す。base64 の '+' はクエリ中で空白として解釈されるため
 * encodeURIComponent する。受け取り側は server.ts の /api/image
 */
export function toImageApiUrl(filePath: string, port: number): string {
  const binary = Array.from(new TextEncoder().encode(filePath), (byte) => String.fromCharCode(byte)).join('');
  return `http://localhost:${port}/api/image?src=${encodeURIComponent(btoa(binary))}`;
}
