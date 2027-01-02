import { describe, it, expect } from 'vitest';
import { isLocalAbsolutePath, toFileUrl, toImageApiUrl } from './pathUtils';

describe('isLocalAbsolutePath', () => {
  it.each([
    '/Users/me/face.png',
    'C:\\Users\\me\\face.png',
    'c:\\Users\\me\\face.png',
    'C:/Users/me/face.png',
    'D:\\配信\\顔画像\\口開き.png',
    '\\\\server\\share\\face.png',
    '//server/share/face.png',
  ])('%s は絶対パスと判定されること', (p) => {
    expect(isLocalAbsolutePath(p)).toBe(true);
  });

  it.each([
    '',
    'face.png',
    'images\\face.png',
    'C:face.png',
    'http://example.com/face.png',
    'https://example.com/face.png',
    'data:image/png;base64,AAAA',
    'blob:http://localhost/xxx',
  ])('%s は絶対パスと判定されないこと', (p) => {
    expect(isLocalAbsolutePath(p)).toBe(false);
  });
});

describe('toFileUrl', () => {
  it('POSIX パスは file:// を付けるだけであること', () => {
    expect(toFileUrl('/Users/me/face.png')).toBe('file:///Users/me/face.png');
  });

  it('ドライブレター付きパス（バックスラッシュ）は file:///C:/... になること', () => {
    expect(toFileUrl('C:\\Users\\me\\face.png')).toBe('file:///C:/Users/me/face.png');
  });

  it('ドライブレター付きパス（スラッシュ）は file:///C:/... になること', () => {
    expect(toFileUrl('C:/Users/me/face.png')).toBe('file:///C:/Users/me/face.png');
  });

  it('UNC パスは file://server/share/... になること', () => {
    expect(toFileUrl('\\\\server\\share\\face.png')).toBe('file://server/share/face.png');
  });

  it('日本語を含む Windows パスも区切りだけ変換されること', () => {
    expect(toFileUrl('D:\\配信\\顔画像\\口開き.png')).toBe('file:///D:/配信/顔画像/口開き.png');
  });
});

describe('toImageApiUrl', () => {
  // server.ts の /api/image と同じ手順で元のパスに戻す
  const decode = (url: string) =>
    Buffer.from(new URL(url).searchParams.get('src') ?? '', 'base64').toString('utf-8');

  it.each([
    '/Users/me/face.png',
    'D:\\配信\\顔画像\\口開き.png',
    '\\\\server\\share\\face.png',
    '/画像/😀 face+1&2.png',
    '/a/>>>???~~~.png', // base64 に '+' と '/' が出るパス
  ])('%s が /api/image で元のパスに戻ること', (path) => {
    const url = toImageApiUrl(path, 3000);
    expect(url.startsWith('http://localhost:3000/api/image?src=')).toBe(true);
    expect(decode(url)).toBe(path);
    expect(url).toBe(
      `http://localhost:3000/api/image?src=${encodeURIComponent(Buffer.from(path).toString('base64'))}`,
    );
  });
});
