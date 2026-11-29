import { describe, it, expect } from 'vitest';
import { isLocalAbsolutePath, toFileUrl } from './pathUtils';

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
