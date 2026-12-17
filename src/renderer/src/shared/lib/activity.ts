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

/**
 * 이 시간 동안 신호가 없으면 끝 신호를 받지 못했어도 그 세션은 끝난 것으로 본다.
 * Claude는 도구 없이 생각하는 동안 아무 신호도 보내지 않으므로 길게 잡고, 에이전트가 죽어 끝 신호가 오지 않을 때만 쓴다.
 * 사용자가 중단한 Claude 세션은 Stop 대신 idle_prompt 알림으로 끝난다.
 */
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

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

/**
 * Claude가 답을 마친 뒤 사용자가 입력하지 않으면 약 60초 뒤에 오는 알림 종류.
 * 사용자가 중단해 Stop이 오지 않은 세션도 이 알림으로 끝낸다.
 */
const IDLE_NOTIFICATION = 'idle_prompt';

/** 사용자 대답을 기다린다는 뜻의 알림 종류. 종류가 없는 알림도 기다림으로 본다. */
const WAIT_NOTIFICATIONS: ReadonlySet<string> = new Set([
  'permission_prompt',
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]);

/** 질문 폼에 답했다는 신호. 답이 끝난 뒤에도 올 수 있어, 진행 중인 세션의 기다림만 푼다. */
const RESUME_WHILE_ACTIVE_EVENT = 'ElicitationResult';

/** Claude Code Notification 본문의 `notification_type`. 없으면 undefined. */
function notificationType(event: HookEvent): string | undefined {
  const payload = event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const type = payload['notification_type'];
  return typeof type === 'string' ? type : undefined;
}

/** 이 신호가 오면 그 세션의 질문이 끝난다. */
const isEnd = (event: HookEvent): boolean =>
  END_EVENTS.has(event.event) ||
  (event.event === 'Notification' && notificationType(event) === IDLE_NOTIFICATION);

/** 작업 중인 세션에 이 신호가 오면 사용자 대답을 기다린다. */
function waitsWhileActive(event: HookEvent): boolean {
  if (!WAIT_WHILE_ACTIVE_EVENTS.has(event.event)) return false;
  if (event.event !== 'Notification') return true;
  const type = notificationType(event);
  return type === undefined || WAIT_NOTIFICATIONS.has(type);
}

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
 * - 끝 신호와 Claude의 idle_prompt 알림은 그 세션을 뺀다.
 * - 작업 신호는 그 세션을 작업 중으로 두고 기다림을 푼다. 시작 신호를 놓친 세션도 작업 중이 된다.
 * - 권한 요청은 그 세션을 기다림으로 둔다. 작업 중일 때 온 대답 요청 알림과 질문 폼도 기다림으로 두고, 질문 폼 응답은 기다림을 푼다.
 * - 그 밖의 신호는 이미 진행 중인 세션의 시각만 갱신해, 도구 없이 길게 답하는 동안 만료되지 않게 한다.
 * 바뀐 것이 없으면 같은 값을 돌려준다.
 */
export function applyHookEvent(sessions: ActiveSessions, event: HookEvent): ActiveSessions {
  const key = sessionKey(event);
  const current = sessions[key];
  const seenAt = event.receivedAt;
  if (isEnd(event)) return current ? without(sessions, key) : sessions;
  if (event.event === PERMISSION_EVENT)
    return withSession(sessions, key, { seenAt, waiting: true });
  if (WORK_EVENTS.has(event.event)) return withSession(sessions, key, { seenAt, waiting: false });
  if (!current) return sessions;
  if (event.event === RESUME_WHILE_ACTIVE_EVENT)
    return withSession(sessions, key, { seenAt, waiting: false });
  const waiting = current.waiting || waitsWhileActive(event);
  return withSession(sessions, key, { seenAt, waiting });
}

/** SESSION_TIMEOUT_MS 동안 신호가 없는 세션을 뺀다. 뺀 것이 없으면 같은 값을 돌려준다. */
export function expireSessions(sessions: ActiveSessions, now: number): ActiveSessions {
  const alive = Object.entries(sessions).filter(([, s]) => now - s.seenAt < SESSION_TIMEOUT_MS);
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
