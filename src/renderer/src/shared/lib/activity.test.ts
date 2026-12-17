import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { HookEvent } from '@renderer/types/bindings/HookEvent';
import {
  activityOf,
  applyHookEvent,
  expireSessions,
  isWorking,
  SESSION_TIMEOUT_MS,
  type ActiveSessions,
} from './activity';

/** 테스트용 훅 이벤트. 필요한 필드만 바꿔 쓴다 */
const hook = (event: string, overrides: Partial<HookEvent> = {}): HookEvent => ({
  agent: 'claude',
  event,
  receivedAt: 1_000,
  sessionId: 's1',
  truncated: false,
  ...overrides,
});

const NONE: ActiveSessions = {};

/** Claude Code의 Notification. 종류는 본문의 `notification_type`에 온다 */
const notification = (type: string): HookEvent =>
  hook('Notification', { payload: { hook_event_name: 'Notification', notification_type: type } });

describe('applyHookEvent', () => {
  it('질문을 보내면 작업 중이 된다', () => {
    expect(isWorking(applyHookEvent(NONE, hook('UserPromptSubmit')))).toBe(true);
  });

  it('시작 신호를 놓쳐도 도구 이벤트가 오면 작업 중이 된다', () => {
    expect(isWorking(applyHookEvent(NONE, hook('PreToolUse')))).toBe(true);
  });

  it.each(['Stop', 'StopFailure', 'SessionEnd', 'Interrupt'])(
    '%s가 오면 그 세션은 끝난다',
    (end) => {
      const working = applyHookEvent(NONE, hook('UserPromptSubmit'));
      expect(isWorking(applyHookEvent(working, hook(end)))).toBe(false);
    },
  );

  it.each(['SessionStart', 'Notification'])('%s만으로는 작업 중이 되지 않는다', (event) => {
    expect(applyHookEvent(NONE, hook(event))).toBe(NONE);
  });

  it.each([
    'MessageDisplay',
    'TaskCompleted',
    'TaskCreated',
    'SubagentStop',
    'PreCompact',
    'PostCompact',
    'PreModelSwitch',
    'PostModelSwitch',
    'Elicitation',
    'ElicitationResult',
    'SomethingNew',
  ])('답이 끝난 뒤 %s가 와도 다시 작업 중이 되지 않는다', (late) => {
    const done = [hook('UserPromptSubmit'), hook('Stop'), hook(late)].reduce(applyHookEvent, NONE);
    expect(isWorking(done)).toBe(false);
  });

  it.each([
    'UserPromptExpansion',
    'PostToolUse',
    'PostToolUseFailure',
    'PostToolBatch',
    'PermissionRequest',
    'SubagentStart',
    'PreModelRequest',
    'PostModelRequest',
  ])('%s는 작업 신호다', (event) => {
    expect(isWorking(applyHookEvent(NONE, hook(event)))).toBe(true);
  });

  it('한 세션이 끝나도 다른 세션이 작업 중이면 작업 중이다', () => {
    const two = applyHookEvent(
      applyHookEvent(NONE, hook('UserPromptSubmit', { sessionId: 'a' })),
      hook('UserPromptSubmit', { sessionId: 'b' }),
    );
    expect(isWorking(applyHookEvent(two, hook('Stop', { sessionId: 'a' })))).toBe(true);
  });

  it('에이전트가 다르면 세션 ID가 같아도 다른 세션이다', () => {
    const claude = applyHookEvent(NONE, hook('UserPromptSubmit'));
    const both = applyHookEvent(claude, hook('UserPromptSubmit', { agent: 'codex' }));
    expect(isWorking(applyHookEvent(both, hook('Stop')))).toBe(true);
  });

  it('작업 중이 아닌 세션의 끝 신호는 상태를 바꾸지 않는다', () => {
    expect(applyHookEvent(NONE, hook('Stop'))).toBe(NONE);
  });

  test.prop([fc.array(fc.constantFrom('UserPromptSubmit', 'PreToolUse', 'PostToolUse'))])(
    '어떤 작업 이벤트 뒤에도 Stop이 오면 작업 중이 아니다',
    (events) => {
      const after = events.reduce((s, e) => applyHookEvent(s, hook(e)), NONE);
      expect(isWorking(applyHookEvent(after, hook('Stop')))).toBe(false);
    },
  );
});

/** 이벤트 이름을 차례로 반영한 결과. */
const run = (...events: readonly (string | HookEvent)[]): ActiveSessions =>
  events.reduce<ActiveSessions>(
    (s, e) => applyHookEvent(s, typeof e === 'string' ? hook(e) : e),
    NONE,
  );

describe('activityOf', () => {
  it('세션이 없으면 대기다', () => {
    expect(activityOf(NONE)).toBe('idle');
  });

  it('작업 신호만 왔으면 작업 중이다', () => {
    expect(activityOf(run('UserPromptSubmit', 'PreToolUse'))).toBe('working');
  });

  it('권한을 물으면 사용자 대답을 기다린다', () => {
    expect(activityOf(run('UserPromptSubmit', 'PermissionRequest'))).toBe('waiting');
  });

  it('시작 신호를 놓쳐도 권한 요청이 오면 기다린다', () => {
    expect(activityOf(run('PermissionRequest'))).toBe('waiting');
  });

  it.each(['PostToolUse', 'PreToolUse', 'PermissionDenied', 'UserPromptSubmit'])(
    '기다리는 중에 %s가 오면 다시 작업 중이다',
    (next) => {
      expect(activityOf(run('UserPromptSubmit', 'PermissionRequest', next))).toBe('working');
    },
  );

  it('작업 중에 입력을 기다린다는 알림이 오면 기다린다', () => {
    expect(activityOf(run('UserPromptSubmit', 'Notification'))).toBe('waiting');
  });

  it('Claude가 답을 마치고 입력을 기다린다는 알림(idle_prompt)이 오면 대기다', () => {
    expect(activityOf(run('UserPromptSubmit', notification('idle_prompt')))).toBe('idle');
  });

  it('Stop 없이 중단된 세션도 idle_prompt가 오면 대기다', () => {
    expect(activityOf(run('PreToolUse', 'PermissionRequest', notification('idle_prompt')))).toBe(
      'idle',
    );
  });

  it.each([
    'permission_prompt',
    'elicitation_dialog',
    'elicitation_url_dialog',
    'agent_needs_input',
  ])('작업 중에 %s 알림이 오면 기다린다', (type) => {
    expect(activityOf(run('UserPromptSubmit', notification(type)))).toBe('waiting');
  });

  it.each(['auth_success', 'agent_completed', 'quota_auto_resume_fired', 'plugin_notification'])(
    '작업 중에 %s 알림이 와도 기다리지 않는다',
    (type) => {
      expect(activityOf(run('UserPromptSubmit', notification(type)))).toBe('working');
    },
  );

  it('질문 폼을 띄우면 기다리고, 답하면 다시 작업 중이다', () => {
    expect(activityOf(run('PreToolUse', 'Elicitation'))).toBe('waiting');
    expect(activityOf(run('PreToolUse', 'Elicitation', 'ElicitationResult'))).toBe('working');
  });

  it('기다리는 중에 온 다른 신호는 기다림을 풀지 않는다', () => {
    expect(activityOf(run('PermissionRequest', 'MessageDisplay', 'Notification'))).toBe('waiting');
  });

  it('기다리는 중에 답이 끝나면 대기다', () => {
    expect(activityOf(run('PermissionRequest', 'Stop'))).toBe('idle');
  });

  it('답이 끝난 뒤 입력을 기다린다는 알림은 무시한다', () => {
    expect(activityOf(run('UserPromptSubmit', 'Stop', 'Notification'))).toBe('idle');
  });

  it('여러 세션 중 하나라도 기다리면 기다림이 우선이다', () => {
    const sessions = run(
      hook('UserPromptSubmit', { sessionId: 'a' }),
      hook('PermissionRequest', { sessionId: 'b' }),
      hook('PreToolUse', { sessionId: 'a' }),
    );
    expect(activityOf(sessions)).toBe('waiting');
  });

  it('기다리는 세션도 작업 중으로 센다', () => {
    expect(isWorking(run('PermissionRequest'))).toBe(true);
  });
});

describe('expireSessions', () => {
  it('도구 없이 20분 동안 생각해도 작업 중으로 남는다', () => {
    const working = applyHookEvent(NONE, hook('UserPromptSubmit', { receivedAt: 0 }));
    expect(isWorking(expireSessions(working, 20 * 60 * 1000))).toBe(true);
  });

  it('SESSION_TIMEOUT_MS 동안 신호가 없으면 그 세션은 끝난 것으로 본다', () => {
    const working = applyHookEvent(NONE, hook('UserPromptSubmit', { receivedAt: 0 }));
    expect(isWorking(expireSessions(working, SESSION_TIMEOUT_MS))).toBe(false);
  });

  it('사용자 대답을 기다리는 세션도 SESSION_TIMEOUT_MS가 지나면 끝난다', () => {
    const waiting = run(hook('PermissionRequest', { receivedAt: 0 }));
    expect(activityOf(expireSessions(waiting, SESSION_TIMEOUT_MS - 1))).toBe('waiting');
    expect(activityOf(expireSessions(waiting, SESSION_TIMEOUT_MS))).toBe('idle');
  });

  it('작업 중에 온 다른 신호도 마지막 신호 시각을 갱신한다', () => {
    const working = applyHookEvent(NONE, hook('UserPromptSubmit', { receivedAt: 0 }));
    const later = applyHookEvent(working, hook('MessageDisplay', { receivedAt: 240_000 }));
    expect(isWorking(expireSessions(later, SESSION_TIMEOUT_MS))).toBe(true);
  });

  it('끝난 세션이 없으면 같은 값을 돌려준다', () => {
    const working = applyHookEvent(NONE, hook('UserPromptSubmit', { receivedAt: 0 }));
    expect(expireSessions(working, 1)).toBe(working);
  });
});
