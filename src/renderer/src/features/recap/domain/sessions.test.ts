import { fc, test } from '@fast-check/vitest';
import { describe, expect, it } from 'vitest';
import type { HookEvent } from '@renderer/types/bindings/HookEvent';
import {
  MAX_SECTIONS,
  RECAP_PERIOD_MS,
  activeSessions,
  closePeriod,
  emptyLog,
  pickSessions,
  recapStats,
  recordEvent,
  toRecapRequest,
  type SessionActivity,
  type SessionLog,
} from './sessions';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);

function prompt(
  sessionId: string | undefined,
  receivedAt: number,
  extra: Partial<HookEvent> = {},
): HookEvent {
  return {
    agent: 'claude',
    event: 'UserPromptSubmit',
    receivedAt,
    truncated: false,
    cwd: '/Users/me/work/namaste-world',
    ...(sessionId === undefined ? {} : { sessionId }),
    payload: {
      hook_event_name: 'UserPromptSubmit',
      transcript_path: `/Users/me/.claude/projects/p/${sessionId ?? 'none'}.jsonl`,
      prompt: '질문',
    },
    ...extra,
  };
}

function activity(
  sessionId: string,
  questions: number,
  lastAt: number,
  extra: Partial<SessionActivity> = {},
): SessionActivity {
  return { agent: 'claude', sessionId, questions, firstAt: lastAt, lastAt, ...extra };
}

describe('emptyLog', () => {
  it('FR-RECAP-002 시나리오 3: 앱을 다시 켜면 모은 세션은 비어 있다', () => {
    expect(emptyLog(T0)).toEqual({ since: T0, sessions: [] });
  });
});

describe('recordEvent', () => {
  it('FR-RECAP-002 시나리오 1: 한 세션의 질문 이벤트가 두 번 오면 질문 수는 2이고 기록 경로와 폴더가 남는다', () => {
    const log = [prompt('s1', T0 + 1000), prompt('s1', T0 + 5000)].reduce(
      recordEvent,
      emptyLog(T0),
    );
    expect(log.sessions).toEqual([
      {
        agent: 'claude',
        sessionId: 's1',
        transcriptPath: '/Users/me/.claude/projects/p/s1.jsonl',
        folder: 'namaste-world',
        questions: 2,
        firstAt: T0 + 1000,
        lastAt: T0 + 5000,
      },
    ]);
  });

  it('FR-RECAP-002: 세션은 에이전트와 세션 ID의 조합으로 나뉜다', () => {
    const log = [
      prompt('same', T0 + 1),
      prompt('same', T0 + 2, { agent: 'codex' }),
      prompt('other', T0 + 3),
    ].reduce(recordEvent, emptyLog(T0));
    expect(log.sessions).toHaveLength(3);
    const claudeSame = log.sessions.find((s) => s.agent === 'claude' && s.sessionId === 'same');
    const codexSame = log.sessions.find((s) => s.agent === 'codex' && s.sessionId === 'same');
    expect(claudeSame?.questions).toBe(1);
    expect(codexSame?.questions).toBe(1);
  });

  it('FR-RECAP-002: 질문 제출이 아닌 이벤트는 세지 않는다', () => {
    const log = emptyLog(T0);
    const toolEvent = prompt('s1', T0 + 1, {
      event: 'PostToolUse',
      toolName: 'Bash',
      payload: { hook_event_name: 'PostToolUse', transcript_path: '/t/s1.jsonl' },
    });
    expect(recordEvent(log, toolEvent)).toEqual(log);
  });

  it('FR-RECAP-002: 세션 ID가 없는 질문 이벤트는 세지 않는다', () => {
    const log = emptyLog(T0);
    expect(recordEvent(log, prompt(undefined, T0 + 1))).toEqual(log);
  });

  it('FR-RECAP-002: 질문 내용은 따로 모으지 않는다', () => {
    const log = recordEvent(
      emptyLog(T0),
      prompt('s1', T0 + 1, {
        payload: { hook_event_name: 'UserPromptSubmit', prompt: '비밀스러운 질문 내용' },
      }),
    );
    expect(JSON.stringify(log)).not.toContain('비밀스러운 질문 내용');
  });

  test.prop([fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 30 })])(
    'FR-RECAP-002: 세션별 질문 수의 합은 받은 질문 이벤트 수와 같다',
    (ids) => {
      const log = ids.map((id, i) => prompt(`s${id}`, T0 + i)).reduce(recordEvent, emptyLog(T0));
      expect(log.sessions.reduce((sum, s) => sum + s.questions, 0)).toBe(ids.length);
      expect(new Set(log.sessions.map((s) => s.sessionId)).size).toBe(log.sessions.length);
    },
  );
  it.each([
    ['C:\\Users\\me\\work\\app', 'app'],
    ['\\\\wsl$\\Ubuntu\\home\\me\\app', 'app'],
    ['/home/me/app', 'app'],
  ])('FR-RECAP-002: cwd %s에서 마지막 폴더 이름 %s를 뽑는다', (cwd, folder) => {
    const log = recordEvent(emptyLog(T0), prompt('s1', T0 + 1, { cwd }));
    expect(log.sessions[0]?.folder).toBe(folder);
  });

  it('FR-RECAP-002: 나중 이벤트에 transcript_path와 cwd가 없으면 앞 값을 유지한다', () => {
    const first = prompt('s1', T0 + 1);
    const { cwd: _cwd, ...withoutCwd } = prompt('s1', T0 + 2);
    const second: HookEvent = {
      ...withoutCwd,
      payload: { hook_event_name: 'UserPromptSubmit', prompt: '질문' },
    };
    const log = [first, second].reduce(recordEvent, emptyLog(T0));
    expect(log.sessions).toHaveLength(1);
    expect(log.sessions[0]).toMatchObject({
      transcriptPath: '/Users/me/.claude/projects/p/s1.jsonl',
      folder: 'namaste-world',
      questions: 2,
      lastAt: T0 + 2,
    });
  });
});

describe('activeSessions', () => {
  it('FR-RECAP-002 시나리오 2: 퇴근 시각에서 8일 전에 마지막으로 활동한 세션은 넣지 않는다', () => {
    const now = T0 + 10 * DAY;
    const log: SessionLog = {
      since: T0,
      sessions: [activity('old', 4, now - 8 * DAY), activity('recent', 1, now - DAY)],
    };
    expect(activeSessions(log, now).map((s) => s.sessionId)).toEqual(['recent']);
  });

  it('FR-RECAP-002: 퇴근 시각에서 정확히 7일 전에 활동한 세션은 넣고 그보다 1ms 이른 세션은 뺀다', () => {
    const now = T0 + 10 * DAY;
    const log: SessionLog = {
      since: T0,
      sessions: [
        activity('edge', 1, now - RECAP_PERIOD_MS),
        activity('older', 1, now - RECAP_PERIOD_MS - 1),
      ],
    };
    expect(activeSessions(log, now).map((s) => s.sessionId)).toEqual(['edge']);
  });

  it('FR-RECAP-002: 퇴근 시각보다 뒤에 활동한 세션은 넣지 않는다', () => {
    const now = T0 + DAY;
    const log: SessionLog = {
      since: T0,
      sessions: [activity('before', 1, now - 1000), activity('after', 1, now + 1000)],
    };
    expect(activeSessions(log, now).map((s) => s.sessionId)).toEqual(['before']);
  });

  test.prop([
    fc.array(fc.integer({ min: -2 * RECAP_PERIOD_MS, max: RECAP_PERIOD_MS }), { maxLength: 20 }),
  ])('FR-RECAP-002: 남는 세션은 모두 퇴근 시각 이하이고 7일 안이다', (offsets) => {
    const now = T0 + 30 * DAY;
    const log: SessionLog = {
      since: T0,
      sessions: offsets.map((offset, i) => activity(`s${i}`, 1, now + offset)),
    };
    activeSessions(log, now).forEach((s) => {
      expect(s.lastAt).toBeLessThanOrEqual(now);
      expect(now - s.lastAt).toBeLessThanOrEqual(RECAP_PERIOD_MS);
    });
  });
});

describe('pickSessions', () => {
  it('FR-RECAP-011 시나리오 1: 질문 수 5, 3, 3, 1인 세션 중 질문 많은 순, 같으면 늦게 활동한 순으로 3개를 고른다', () => {
    const sessions = [
      activity('one', 1, T0 + 9000),
      activity('three-early', 3, T0 + 1000),
      activity('five', 5, T0 + 2000),
      activity('three-late', 3, T0 + 3000),
    ];
    expect(pickSessions(sessions).map((s) => s.sessionId)).toEqual([
      'five',
      'three-late',
      'three-early',
    ]);
  });

  it('FR-RECAP-011: 기본 최대 개수는 3이다', () => {
    expect(MAX_SECTIONS).toBe(3);
  });

  it('FR-RECAP-011 시나리오 2: 같은 폴더의 두 세션은 따로 고른다', () => {
    const sessions = [
      activity('a', 2, T0 + 1, { folder: 'app' }),
      activity('b', 1, T0 + 2, { folder: 'app' }),
    ];
    expect(pickSessions(sessions).map((s) => s.sessionId)).toEqual(['a', 'b']);
  });

  test.prop([
    fc.array(
      fc.record({
        questions: fc.integer({ min: 1, max: 10 }),
        lastAt: fc.integer({ min: 0, max: 1_000_000 }),
      }),
      { maxLength: 12 },
    ),
    fc.integer({ min: 0, max: 5 }),
  ])(
    'FR-RECAP-011: max개 이하를 질문 수 내림차순, 같으면 lastAt 내림차순으로 고른다',
    (raw, max) => {
      const sessions = raw.map((r, i) => activity(`s${i}`, r.questions, r.lastAt));
      const picked = pickSessions(sessions, max);
      expect(picked.length).toBe(Math.min(max, sessions.length));
      picked.forEach((s) => expect(sessions).toContain(s));
      picked.slice(1).forEach((s, i) => {
        const prev = picked[i];
        expect(
          prev.questions > s.questions ||
            (prev.questions === s.questions && prev.lastAt >= s.lastAt),
        ).toBe(true);
      });
      const minPicked = picked[picked.length - 1];
      if (minPicked !== undefined) {
        sessions
          .filter((s) => !picked.includes(s))
          .forEach((s) => expect(s.questions).toBeLessThanOrEqual(minPicked.questions));
      }
    },
  );
});

describe('toRecapRequest', () => {
  it('FR-RECAP-003: 고른 세션의 에이전트, 세션 ID, 기록 경로, 폴더, 질문 수와 ISO 기간을 넘긴다', () => {
    const picked = [
      activity('s1', 2, T0 + 10, { transcriptPath: '/t/s1.jsonl', folder: 'app' }),
      activity('s2', 1, T0 + 20, { agent: 'codex' }),
    ];
    expect(toRecapRequest(picked, T0, T0 + DAY)).toEqual({
      sessions: [
        {
          agent: 'claude',
          sessionId: 's1',
          transcriptPath: '/t/s1.jsonl',
          folder: 'app',
          questions: 2,
        },
        { agent: 'codex', sessionId: 's2', questions: 1 },
      ],
      since: new Date(T0).toISOString(),
      until: new Date(T0 + DAY).toISOString(),
    });
  });
});

describe('recapStats', () => {
  it('FR-RECAP-006: 전체 질문 수와 폴더별 질문 수를 많은 순, 같으면 이름순으로 센다', () => {
    const sessions = [
      activity('a', 2, T0, { folder: 'beta' }),
      activity('b', 3, T0, { folder: 'alpha' }),
      activity('c', 1, T0, { folder: 'beta' }),
      activity('d', 1, T0, { folder: 'gamma' }),
      activity('e', 4, T0),
    ];
    expect(recapStats(sessions)).toEqual({
      total: 11,
      folders: [
        { name: 'alpha', count: 3 },
        { name: 'beta', count: 3 },
        { name: 'gamma', count: 1 },
      ],
    });
  });

  it('FR-RECAP-007: 세션이 없으면 질문 수는 0이다', () => {
    expect(recapStats([])).toEqual({ total: 0, folders: [] });
  });
});

describe('closePeriod', () => {
  it('FR-RECAP-016: 출근하면 모은 세션을 비우고 그 시각부터 새 기간을 시작한다', () => {
    const log = recordEvent(emptyLog(T0), prompt('s1', T0 + 1000));
    const clockIn = T0 + DAY;
    expect(closePeriod(log, clockIn)).toEqual({ since: clockIn, sessions: [] });
  });

  it('FR-RECAP-016 시나리오 1: 퇴근한 동안의 질문은 다음 하루 정리에 들어가지 않는다', () => {
    const clockOut = T0 + 1000;
    const clockIn = T0 + 5000;
    const afterClockOut = recordEvent(
      closePeriod(emptyLog(T0), clockOut),
      prompt('off', T0 + 2000),
    );
    const afterClockIn = recordEvent(closePeriod(afterClockOut, clockIn), prompt('on', T0 + 6000));
    expect(activeSessions(afterClockIn, T0 + 7000).map((s) => s.sessionId)).toEqual(['on']);
  });
});
