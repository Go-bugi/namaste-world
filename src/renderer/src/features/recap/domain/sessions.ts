import type { AgentKind } from '@renderer/types/bindings/AgentKind';
import type { HookEvent } from '@renderer/types/bindings/HookEvent';
import type { RecapRequest } from '@renderer/types/bindings/RecapRequest';

/** 기간 안에서 활동한 세션 하나. 키는 agent와 sessionId의 조합이다. */
export type SessionActivity = {
  readonly agent: AgentKind;
  readonly sessionId: string;
  /** 훅 입력의 transcript_path. 없으면 undefined */
  readonly transcriptPath?: string;
  /** cwd의 마지막 폴더 이름 */
  readonly folder?: string;
  readonly questions: number;
  /** 처음과 마지막 질문을 받은 시각(Unix ms) */
  readonly firstAt: number;
  readonly lastAt: number;
};

/** 직전 퇴근이나 출근(`since`) 뒤로 모은 세션. */
export type SessionLog = {
  readonly since: number;
  readonly sessions: readonly SessionActivity[];
};

/** 폴더별 질문 수. */
export type FolderCount = { readonly name: string; readonly count: number };

/** 요약을 받지 못했을 때도 보여 줄 수치. */
export type RecapStats = {
  readonly total: number;
  /** 질문 수가 많은 폴더부터. 같으면 이름순이다. 폴더를 모르는 세션은 넣지 않는다. */
  readonly folders: readonly FolderCount[];
};

/** 하루 정리에 담는 최대 기간(D-07). */
export const RECAP_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

/** 영상에 넣는 세션 섹션 최대 개수(FR-RECAP-011). */
export const MAX_SECTIONS = 3;

export const emptyLog = (since: number): SessionLog => ({ since, sessions: [] });

/** 질문 이벤트 이름. Claude Code와 Codex가 같은 이름을 쓴다. */
const PROMPT_EVENT = 'UserPromptSubmit';

/** 경로의 마지막 폴더 이름. `/`와 `\\`를 모두 구분자로 본다. */
function folderName(cwd: string | undefined): string | undefined {
  const parts = (cwd ?? '').split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : undefined;
}

/** 훅 입력의 `transcript_path`. 문자열이 아니면 undefined다. */
function transcriptPathOf(event: HookEvent): string | undefined {
  const payload = event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined;
  const path = payload.transcript_path;
  return typeof path === 'string' && path.length > 0 ? path : undefined;
}

/**
 * 질문 제출 이벤트(`UserPromptSubmit`)면 그 세션의 질문 수를 1 늘리고 lastAt, transcriptPath, folder를 갱신한다.
 * 처음 보는 세션이면 새로 넣는다. sessionId가 없거나 다른 이벤트면 log를 그대로 돌려준다.
 * transcriptPath는 payload의 `transcript_path` 문자열이다. 값이 없는 이벤트는 앞 값을 지우지 않는다.
 */
export function recordEvent(log: SessionLog, event: HookEvent): SessionLog {
  const sessionId = event.sessionId;
  if (event.event !== PROMPT_EVENT || sessionId === undefined || sessionId.length === 0) return log;
  const transcriptPath = transcriptPathOf(event);
  const folder = folderName(event.cwd);
  const same = (s: SessionActivity): boolean =>
    s.agent === event.agent && s.sessionId === sessionId;
  const known = log.sessions.find(same);
  const path = transcriptPath ?? known?.transcriptPath;
  const place = folder ?? known?.folder;
  const updated: SessionActivity = {
    agent: event.agent,
    sessionId,
    questions: (known?.questions ?? 0) + 1,
    firstAt: known?.firstAt ?? event.receivedAt,
    lastAt: event.receivedAt,
    ...(path === undefined ? {} : { transcriptPath: path }),
    ...(place === undefined ? {} : { folder: place }),
  };
  return {
    ...log,
    sessions:
      known === undefined
        ? [...log.sessions, updated]
        : log.sessions.map((s) => (same(s) ? updated : s)),
  };
}

/** now 기준 lastAt이 7일 안이고 now 이하인 세션. */
export const activeSessions = (log: SessionLog, now: number): readonly SessionActivity[] =>
  log.sessions.filter((s) => s.lastAt <= now && s.lastAt >= now - RECAP_PERIOD_MS);

/** 질문 수가 많은 순, 같으면 lastAt이 늦은 순으로 max개(FR-RECAP-011). */
export const pickSessions = (
  sessions: readonly SessionActivity[],
  max: number = MAX_SECTIONS,
): readonly SessionActivity[] =>
  [...sessions]
    .sort((a, b) => b.questions - a.questions || b.lastAt - a.lastAt)
    .slice(0, Math.max(0, max));

/** 고른 세션으로 요약 요청을 만든다. since, until은 Unix ms이고 ISO 문자열로 바꾼다. */
export const toRecapRequest = (
  picked: readonly SessionActivity[],
  since: number,
  until: number,
): RecapRequest => ({
  sessions: picked.map((s) => ({
    agent: s.agent,
    sessionId: s.sessionId,
    ...(s.transcriptPath === undefined ? {} : { transcriptPath: s.transcriptPath }),
    ...(s.folder === undefined ? {} : { folder: s.folder }),
    questions: s.questions,
  })),
  since: new Date(since).toISOString(),
  until: new Date(until).toISOString(),
});

/** 기간 전체의 질문 수와 폴더별 질문 수(많은 순, 같으면 이름순). */
export function recapStats(sessions: readonly SessionActivity[]): RecapStats {
  const counts = sessions.reduce<Record<string, number>>(
    (acc, s) =>
      s.folder === undefined ? acc : { ...acc, [s.folder]: (acc[s.folder] ?? 0) + s.questions },
    {},
  );
  const folders = Object.keys(counts)
    .map((name) => ({ name, count: counts[name] ?? 0 }))
    .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { total: sessions.reduce((sum, s) => sum + s.questions, 0), folders };
}

/** until에 퇴근이나 출근을 했다. 모은 세션을 비우고 until부터 새 기간을 시작한다. */
export const closePeriod = (_log: SessionLog, until: number): SessionLog => emptyLog(until);
