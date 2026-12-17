import { describe, expect, it } from 'vitest';
import type { DetectionRow } from './detectionView';
import type { InstallRow } from './installView';
import { loginTone, statusTone } from './tone';

describe('statusTone', () => {
  it.each<[DetectionRow['statusLabel'] | InstallRow['statusLabel'], ReturnType<typeof statusTone>]>(
    [
      ['설치됨', 'ok'],
      ['새로 설치함', 'ok'],
      ['이미 설치됨', 'ok'],
      ['설치되지 않음', 'muted'],
      ['멈춤', 'muted'],
      ['확인 실패', 'error'],
      ['실패', 'error'],
    ],
  )('%s → %s', (label, tone) => {
    expect(statusTone(label)).toBe(tone);
  });
});

describe('loginTone', () => {
  it('확인 전이면 muted', () => {
    expect(loginTone(undefined)).toBe('muted');
  });

  it('로그인됨이면 ok', () => {
    expect(loginTone({ kind: 'loggedIn', method: 'subscription' })).toBe('ok');
  });

  it('로그인 안 됨은 안내를 따르면 되므로 muted', () => {
    expect(loginTone({ kind: 'loggedOut' })).toBe('muted');
  });

  it('확인 실패면 error', () => {
    expect(loginTone({ kind: 'failed', reason: { kind: 'timeout' } })).toBe('error');
  });
});
