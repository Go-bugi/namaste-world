import { describe, expect, it } from 'vitest';
import type { RecapSummary } from '@renderer/types/bindings/RecapSummary';
import { estimateSeconds } from './cues';
import { buildScript, thumbnailOf, type RecapScript } from './script';
import type { RecapStats, SessionActivity } from './sessions';

function activity(
  sessionId: string,
  questions: number,
  extra: Partial<SessionActivity> = {},
): SessionActivity {
  return { agent: 'claude', sessionId, questions, firstAt: 0, lastAt: 0, ...extra };
}

const stats: RecapStats = {
  total: 7,
  folders: [
    { name: 'namaste-world', count: 5 },
    { name: 'blog', count: 2 },
  ],
};

const picked = [activity('s1', 4, { folder: 'namaste-world' }), activity('s2', 2)];

const summary: RecapSummary = {
  sessions: [
    {
      sessionId: 's2',
      workType: '기능 개발',
      done: ['로그인 화면을 만들었어요', '폼 검사를 붙였어요'],
      difficulty: '막힌 곳 없이 진행했어요',
    },
    {
      sessionId: 's1',
      workType: '버그 수정',
      done: ['창 위치 버그를 고쳤어요', '테스트를 추가했어요'],
      difficulty: '배율 계산이 헷갈렸어요',
    },
  ],
};

const topics = (script: RecapScript) => script.segments.filter((s) => s.kind === 'topic');

describe('buildScript', () => {
  it('FR-RECAP-011 시나리오 4: 세션 두 개를 요약하면 인트로, 세션 섹션 두 개, 아웃트로 순서다', () => {
    const script = buildScript(stats, picked, summary);
    expect(script.segments.map((s) => s.kind)).toEqual(['intro', 'topic', 'topic', 'outro']);
  });

  it('FR-RECAP-011 시나리오 3: 섹션 제목에 작업 유형이 보이고 자막은 한 일 2줄, 어려웠던 점 1줄 순서다', () => {
    const script = buildScript(stats, picked, summary);
    expect(topics(script)).toEqual([
      {
        kind: 'topic',
        title: '버그 수정 · namaste-world',
        lines: ['창 위치 버그를 고쳤어요', '테스트를 추가했어요', '배율 계산이 헷갈렸어요'],
      },
      {
        kind: 'topic',
        title: '기능 개발 · 작업',
        lines: ['로그인 화면을 만들었어요', '폼 검사를 붙였어요', '막힌 곳 없이 진행했어요'],
      },
    ]);
  });

  it('FR-RECAP-005 시나리오 1: 작업 유형이 버그 수정이면 그 세션 섹션 제목에 들어간다', () => {
    const script = buildScript(stats, picked, summary);
    expect(topics(script)[0]?.title).toContain('버그 수정');
  });

  it('FR-RECAP-011 시나리오 2: 같은 폴더의 두 세션은 각각 따로 섹션이 된다', () => {
    const samePicked = [activity('a', 3, { folder: 'app' }), activity('b', 2, { folder: 'app' })];
    const sameSummary: RecapSummary = {
      sessions: [
        { sessionId: 'a', workType: '리팩터링', done: ['가', '나'], difficulty: '다' },
        { sessionId: 'b', workType: '문서', done: ['라', '마'], difficulty: '바' },
      ],
    };
    const script = buildScript(
      { total: 5, folders: [{ name: 'app', count: 5 }] },
      samePicked,
      sameSummary,
    );
    expect(topics(script).map((s) => s.title)).toEqual(['리팩터링 · app', '문서 · app']);
  });

  it('FR-RECAP-011: 요약에 없는 세션은 섹션을 만들지 않는다', () => {
    const partial: RecapSummary = {
      sessions: summary.sessions.filter((s) => s.sessionId === 's1'),
    };
    const script = buildScript(stats, picked, partial);
    expect(topics(script).map((s) => s.title)).toEqual(['버그 수정 · namaste-world']);
  });

  it('FR-RECAP-011: 아웃트로에는 기간 전체의 질문 수가 들어가고 영상의 질문 수도 전체 질문 수다', () => {
    const script = buildScript(stats, picked, summary);
    const outro = script.segments[script.segments.length - 1];
    expect(outro?.kind).toBe('outro');
    expect(outro?.lines.join(' ')).toContain('7');
    expect(script.questions).toBe(7);
  });

  it('FR-RECAP-006 시나리오 1: 읽을 대화 기록이 없으면 수치 섹션과 안내가 든 영상이다', () => {
    const script = buildScript(stats, picked, undefined, { kind: 'noTranscript' });
    expect(script.notice).toBe('읽을 수 있는 대화 기록이 없어 수치만 보여 줘요');
    expect(script.segments[0]?.kind).toBe('intro');
    expect(script.segments[script.segments.length - 1]?.kind).toBe('outro');
    const middle = script.segments.slice(1, -1);
    expect(middle.length).toBeGreaterThan(0);
    expect(JSON.stringify(middle)).toContain('namaste-world');
    expect(script.questions).toBe(7);
  });

  it('FR-RECAP-006 시나리오 2: 시간 초과면 수치 섹션과 기록 없음과는 다른 안내가 든 영상이다', () => {
    const script = buildScript(stats, picked, undefined, { kind: 'timeout' });
    const noTranscript = buildScript(stats, picked, undefined, { kind: 'noTranscript' });
    expect(script.notice).toBeDefined();
    expect(script.notice).not.toBe(noTranscript.notice);
    expect(JSON.stringify(script.segments.slice(1, -1))).toContain('namaste-world');
  });

  it('FR-RECAP-006: 요약이 왔지만 남는 섹션이 없으면 수치 섹션을 넣는다', () => {
    const unrelated: RecapSummary = {
      sessions: [{ sessionId: 'zzz', workType: '기타', done: ['가'], difficulty: '나' }],
    };
    const script = buildScript(stats, picked, unrelated);
    expect(script.segments.length).toBeGreaterThan(2);
    expect(JSON.stringify(script.segments.slice(1, -1))).toContain('namaste-world');
  });

  it('FR-RECAP-007 시나리오 1: 질문 없이 퇴근하면 질문 수 0인 쉬는 날 영상이고 세션 섹션이 없다', () => {
    const script = buildScript({ total: 0, folders: [] }, []);
    expect(script.questions).toBe(0);
    expect(script.segments.flatMap((s) => s.lines).length).toBeGreaterThan(0);
    expect(thumbnailOf(script).headline).toBe('오늘은 쉬는 날');
  });

  it('FR-RECAP-007 시나리오 1: 쉬는 날 아웃트로 첫 줄은 질문이 없었다는 자막이다', () => {
    const script = buildScript({ total: 0, folders: [] }, []);
    const outro = script.segments[script.segments.length - 1];
    expect(outro?.kind).toBe('outro');
    expect(outro?.lines[0]).toBe('오늘은 받은 질문이 없었어요. 쉬는 날이네요!');
  });

  it.each([
    ['noSelection', '고른 에이전트가 없어 수치만 보여 줘요'],
    ['notInstalled', '에이전트를 찾지 못해 수치만 보여 줘요'],
    ['spawnFailed', '에이전트를 실행하지 못해 수치만 보여 줘요'],
    ['timeout', '요약이 너무 오래 걸려 수치만 보여 줘요'],
    ['badOutput', '요약을 읽지 못해 수치만 보여 줘요'],
    ['noTranscript', '읽을 수 있는 대화 기록이 없어 수치만 보여 줘요'],
    ['ipc', '요약을 받지 못해 수치만 보여 줘요'],
  ])('FR-RECAP-006: 실패 이유 %s의 안내는 "%s"이다', (kind, notice) => {
    const script = buildScript(stats, picked, undefined, { kind });
    expect(script.notice).toBe(notice);
    expect(JSON.stringify(script.segments.slice(1, -1))).toContain('namaste-world');
  });

  it('SC-RECAP-002 시나리오 1: 세션 섹션 3개에 자막이 3줄씩, 줄마다 35자인 영상은 60초 안에 끝난다', () => {
    const line = '가'.repeat(35);
    const three = [activity('a', 3), activity('b', 2), activity('c', 1)];
    const longSummary: RecapSummary = {
      sessions: three.map((s) => ({
        sessionId: s.sessionId,
        workType: '기능 개발',
        done: [line, line],
        difficulty: line,
      })),
    };
    const script = buildScript({ total: 6, folders: [] }, three, longSummary);
    expect(topics(script)).toHaveLength(3);
    expect(estimateSeconds(script)).toBeLessThanOrEqual(60);
  });
});

describe('thumbnailOf', () => {
  it('FR-RECAP-009: 큰 제목은 첫 섹션 제목이고 다른 섹션 제목은 최대 3개, 질문 수 배지가 붙는다', () => {
    const video: RecapScript = {
      questions: 12,
      segments: [
        { kind: 'intro', lines: ['안녕'] },
        { kind: 'topic', title: '하나', lines: [] },
        { kind: 'topic', title: '둘', lines: [] },
        { kind: 'topic', title: '셋', lines: [] },
        { kind: 'topic', title: '넷', lines: [] },
        { kind: 'topic', title: '다섯', lines: [] },
        { kind: 'outro', lines: ['끝'] },
      ],
    };
    const thumbnail = thumbnailOf(video);
    expect(thumbnail.headline).toBe('하나');
    expect(thumbnail.chips).toEqual(['둘', '셋', '넷']);
    expect(thumbnail.badge).toContain('12');
  });
});
