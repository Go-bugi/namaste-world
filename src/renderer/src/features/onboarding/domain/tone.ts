import type { LoginStatus } from '@renderer/types/bindings/LoginStatus';
import type { DetectionRow } from './detectionView';
import type { InstallRow } from './installView';

/** 상태 줄 앞에 찍는 점의 색. ok는 쓸 수 있음, muted는 없거나 멈춤, error는 확인이나 설치 실패다. */
export type StatusTone = 'ok' | 'muted' | 'error';

/** 감지와 훅 설치 결과의 상태 문구를 점 색으로 바꾼다. */
export function statusTone(
  label: DetectionRow['statusLabel'] | InstallRow['statusLabel'],
): StatusTone {
  switch (label) {
    case '설치됨':
    case '새로 설치함':
    case '이미 설치됨':
      return 'ok';
    case '설치되지 않음':
    case '멈춤':
      return 'muted';
    case '확인 실패':
    case '실패':
      return 'error';
  }
}

/** 로그인 확인 결과의 점 색. 확인 전과 로그인 안 됨은 muted다. 로그인 안 됨은 아래 안내를 따르면 되기 때문이다. */
export function loginTone(status: LoginStatus | undefined): StatusTone {
  if (status === undefined) return 'muted';
  switch (status.kind) {
    case 'loggedIn':
      return 'ok';
    case 'loggedOut':
      return 'muted';
    case 'failed':
      return 'error';
  }
}
