import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { Selection } from '@renderer/types/bindings/Selection';
import { hasTabs, initialTab, tabForKey } from './tabs';

const selection: Selection = {
  agent: 'codex',
  environment: { kind: 'macos' },
  model: 'gpt-5.6-sol',
};

describe('hasTabs', () => {
  it('FR-STATUS-001 시나리오 1, 4: 고른 값도 읽을 수 있는 저장한 값도 없으면 탭 줄이 없다', () => {
    expect(hasTabs({ finishedThisRun: false })).toBe(false);
  });

  it('FR-STATUS-001 시나리오 2: 이번 실행에서 시작 설정을 마쳤으면 탭 줄이 있다', () => {
    expect(hasTabs({ selection, finishedThisRun: true })).toBe(true);
  });

  it('FR-STATUS-001 시나리오 3: 지난 실행에서 저장한 값이 있으면 탭 줄이 있다', () => {
    expect(hasTabs({ selection, finishedThisRun: false })).toBe(true);
  });
});

describe('initialTab', () => {
  it('FR-STATUS-002 시나리오 1: 이번 실행에서 아직 마치지 않았으면 설정 탭이다', () => {
    expect(initialTab({ selection, finishedThisRun: false })).toBe('setup');
  });

  it('FR-STATUS-002 시나리오 2, 3: 이번 실행에서 마쳤으면 상태 탭이다', () => {
    expect(initialTab({ selection, finishedThisRun: true })).toBe('status');
  });
});

describe('tabForKey', () => {
  it('FR-STATUS-003 시나리오 3: 설정 탭에서 오른쪽 화살표를 누르면 상태 탭이다', () => {
    expect(tabForKey('setup', 'ArrowRight')).toBe('status');
  });

  it('FR-STATUS-003: 상태 탭에서 왼쪽 화살표를 누르면 설정 탭이다', () => {
    expect(tabForKey('status', 'ArrowLeft')).toBe('setup');
  });

  it('FR-STATUS-003: 화살표는 양 끝에서 반대쪽 끝으로 돈다', () => {
    expect(tabForKey('status', 'ArrowRight')).toBe('setup');
    expect(tabForKey('setup', 'ArrowLeft')).toBe('status');
  });

  it.each(['setup', 'status'] as const)(
    'FR-STATUS-003: %s 탭에서 Home은 첫 탭, End는 마지막 탭이다',
    (current) => {
      expect(tabForKey(current, 'Home')).toBe('setup');
      expect(tabForKey(current, 'End')).toBe('status');
    },
  );

  const handled = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  const otherKey = fc
    .oneof(fc.constantFrom('Tab', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'a'), fc.string())
    .filter((key) => !handled.includes(key));

  test.prop([fc.constantFrom('setup' as const, 'status' as const), otherKey])(
    'FR-STATUS-003: 다른 키는 탭을 바꾸지 않는다',
    (current, key) => {
      expect(tabForKey(current, key)).toBeUndefined();
    },
  );
});
