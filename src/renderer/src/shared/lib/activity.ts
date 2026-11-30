import type { HookEvent } from '@renderer/types/bindings/HookEvent';

/** 진행 중인 세션 하나의 상태. */
export type SessionState = {
  /** 마지막 신호 시각(Unix ms). */
  readonly seenAt: number;
  /** 사용자 대답(권한 허락, 질문 폼 응답 등)을 기다리는 중이다. */
  readonly waiting: boolean;
};

/** 진행 중인 세션. 키는 `에이전트:세션 ID`다. */
export type ActiveSessions = Readonly<Record<string, SessionState>>;

/** 캐릭터가 보여 줄 상태. 대기, 작업 중, 사용자 대답 기다림이다. */
export type Activity = 'idle' | 'working' | 'waiting';

/** 이 시간 동안 신호가 없으면 끝 신호를 받지 못했어도 그 세션은 끝난 것으로 본다. */
export const SESSION_TIMEOUT_MS = 5 * 60 * 1000;

/** 사용자 대답을 기다리는 세션은 사람이 자리를 비울 수 있어 더 오래 기다린다. */
export const WAITING_TIMEOUT_MS = 30 * 60 * 1000;

/** 그 세션의 질문이 끝났다는 신호. */
const END_EVENTS: ReadonlySet<string> = new Set(['Stop', 'StopFailure', 'SessionEnd', 'Interrupt']);

/**
 * 에이전트가 답을 만드는 동안에만 오는 신호. 이 신호가 와야 작업 중이 되고, 기다림도 풀린다.
 * 메시지 표시, 백그라운드 작업 완료, 서브에이전트 종료, 모델 전환, 압축처럼 답이 끝난 뒤에도 오는 신호는 넣지 않는다.
 */
const WORK_EVENTS: ReadonlySet<string> = new Set([
  'UserPromptSubmit',
  'UserPromptExpansion',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'PermissionDenied',
  'SubagentStart',
  'PreModelRequest',
  'PostModelRequest',
]);

/** 권한 요청. 시작 신호를 놓친 세션이라도 이 신호가 오면 사용자 대답을 기다린다. */
const PERMISSION_EVENT = 'PermissionRequest';

/**
 * 작업 중인 세션에서만 사용자 대답을 기다린다는 뜻이 되는 신호.
 * 입력을 기다린다는 알림은 답이 끝난 뒤에도 오므로 작업 중일 때만 센다.
 */
const WAIT_WHILE_ACTIVE_EVENTS: ReadonlySet<string> = new Set(['Notification', 'Elicitation']);

/** 질문 폼에 답했다는 신호. 답이 끝난 뒤에도 올 수 있어, 진행 중인 세션의 기다림만 푼다. */
const RESUME_WHILE_ACTIVE_EVENT = 'ElicitationResult';

const sessionKey = (event: HookEvent): string => `${event.agent}:${event.sessionId ?? ''}`;

const without = (sessions: ActiveSessions, key: string): ActiveSessions =>
  Object.fromEntries(Object.entries(sessions).filter(([k]) => k !== key));

const withSession = (
  sessions: ActiveSessions,
  key: string,
  state: SessionState,
): ActiveSessions => ({ ...sessions, [key]: state });

/**
 * 훅 이벤트 하나를 반영한다.
 * - 끝 신호는 그 세션을 뺀다.
 * - 작업 신호는 그 세션을 작업 중으로 두고 기다림을 푼다. 시작 신호를 놓친 세션도 작업 중이 된다.
 * - 권한 요청은 그 세션을 기다림으로 둔다. 작업 중일 때 온 알림과 질문 폼도 기다림으로 두고, 질문 폼 응답은 기다림을 푼다.
 * - 그 밖의 신호는 이미 진행 중인 세션의 시각만 갱신해, 도구 없이 길게 답하는 동안 만료되지 않게 한다.
 * 바뀐 것이 없으면 같은 값을 돌려준다.
 */
export function applyHookEvent(sessions: ActiveSessions, event: HookEvent): ActiveSessions {
  const key = sessionKey(event);
  const current = sessions[key];
  const seenAt = event.receivedAt;
  if (END_EVENTS.has(event.event)) return current ? without(sessions, key) : sessions;
  if (event.event === PERMISSION_EVENT)
    return withSession(sessions, key, { seenAt, waiting: true });
  if (WORK_EVENTS.has(event.event)) return withSession(sessions, key, { seenAt, waiting: false });
  if (!current) return sessions;
  if (event.event === RESUME_WHILE_ACTIVE_EVENT)
    return withSession(sessions, key, { seenAt, waiting: false });
  const waiting = current.waiting || WAIT_WHILE_ACTIVE_EVENTS.has(event.event);
  return withSession(sessions, key, { seenAt, waiting });
}

/**
 * 오래 신호가 없는 세션을 뺀다. 작업 중이면 SESSION_TIMEOUT_MS, 사용자 대답을 기다리면 WAITING_TIMEOUT_MS가 기준이다.
 * 뺀 것이 없으면 같은 값을 돌려준다.
 */
export function expireSessions(sessions: ActiveSessions, now: number): ActiveSessions {
  const alive = Object.entries(sessions).filter(
    ([, s]) => now - s.seenAt < (s.waiting ? WAITING_TIMEOUT_MS : SESSION_TIMEOUT_MS),
  );
  return alive.length === Object.keys(sessions).length ? sessions : Object.fromEntries(alive);
}

/** 진행 중인 세션이 하나라도 있다. 사용자 대답을 기다리는 세션도 센다. */
export const isWorking = (sessions: ActiveSessions): boolean => Object.keys(sessions).length > 0;

/** 캐릭터가 보여 줄 상태. 세션이 여럿이면 기다림 > 작업 중 > 대기 순으로 하나만 고른다. */
export function activityOf(sessions: ActiveSessions): Activity {
  const states = Object.values(sessions);
  if (states.some((s) => s.waiting)) return 'waiting';
  return states.length > 0 ? 'working' : 'idle';
}
