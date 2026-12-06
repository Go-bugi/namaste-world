import type { RecapSegment } from '@renderer/types/bindings/RecapSegment';
import type { RecapSummary } from '@renderer/types/bindings/RecapSummary';
import type { RecapVideo } from '@renderer/types/bindings/RecapVideo';
import type { RecapStats, SessionActivity } from './sessions';

/** 영상의 한 부분. 인트로, 주제 섹션, 아웃트로 순서로 이어진다(D-08). */
export type Segment = RecapSegment;

/** 재생할 영상 대본. 영상 창에 넘기므로 Rust가 정의한 타입을 쓴다. */
export type RecapScript = RecapVideo;

/** 요약을 받지 못한 이유. Rust 명령 에러와 IPC 에러 모두 `kind`로 구분한다. */
export type RecapFailure = { readonly kind: string };

/** 수치 섹션에 넣는 폴더 최대 개수. */
const MAX_FOLDER_LINES = 2;

const intro: Segment = {
  kind: 'intro',
  lines: ['안녕하세요 여러분, 나마스테!', '오늘 우리가 한 일을 같이 볼까요?'],
};

/** 질문이 하나도 없는 기간의 짧은 영상(D-07). */
const restDay: RecapScript = {
  questions: 0,
  segments: [
    { kind: 'intro', lines: ['안녕하세요 여러분, 나마스테!'] },
    {
      kind: 'outro',
      lines: ['오늘은 받은 질문이 없었어요. 쉬는 날이네요!', '구독과 좋아요, 내일 또 만나요!'],
    },
  ],
};

/** 요약 대신 보여 줄 수치 섹션. */
function statsSegment(stats: RecapStats): Segment {
  const folders = stats.folders
    .slice(0, MAX_FOLDER_LINES)
    .map((folder) => `${folder.name}에서 질문 ${folder.count}개를 했어요.`);
  return {
    kind: 'topic',
    title: '오늘의 숫자',
    lines: [`오늘은 질문을 모두 ${stats.total}개 했어요. 아주 좋아요!`, ...folders],
  };
}

const outro = (stats: RecapStats): Segment => ({
  kind: 'outro',
  lines: [`오늘 질문은 모두 ${stats.total}개였어요.`, '구독과 좋아요, 잊지 마세요!'],
});

const FAILURE_NOTICE: Record<string, string> = {
  noSelection: '고른 에이전트가 없어 수치만 보여 줘요',
  notInstalled: '에이전트를 찾지 못해 수치만 보여 줘요',
  noTranscript: '읽을 수 있는 대화 기록이 없어 수치만 보여 줘요',
  spawnFailed: '에이전트를 실행하지 못해 수치만 보여 줘요',
  timeout: '요약이 너무 오래 걸려 수치만 보여 줘요',
  badOutput: '요약을 읽지 못해 수치만 보여 줘요',
};

/** 알 수 없는 실패이거나, 요약은 왔지만 쓸 섹션이 없을 때의 안내. */
const UNKNOWN_FAILURE = '요약을 받지 못해 수치만 보여 줘요';

/**
 * 영상 대본. 질문이 0개면 쉬는 날 영상.
 * summary가 있으면 picked 순서대로 세션 섹션을 만든다. 제목은 `${workType} · ${folder ?? '작업'}`, 자막은 done 2줄과 difficulty 1줄.
 * summary에 없는 세션은 섹션을 만들지 않는다. 섹션이 하나도 없거나 summary가 없으면 수치 섹션과 failure에 맞는 안내를 넣는다.
 * failure.kind가 noTranscript면 "읽을 수 있는 대화 기록이 없어 수치만 보여 줘요".
 */
export function buildScript(
  stats: RecapStats,
  picked: readonly SessionActivity[],
  summary?: RecapSummary,
  failure?: RecapFailure,
): RecapScript {
  if (stats.total === 0) return restDay;
  const sections: Segment[] = picked.flatMap((session) => {
    const found = summary?.sessions.find((s) => s.sessionId === session.sessionId);
    return found === undefined
      ? []
      : [
          {
            kind: 'topic' as const,
            title: `${found.workType} · ${session.folder ?? '작업'}`,
            lines: [...found.done, found.difficulty],
          },
        ];
  });
  if (sections.length > 0) {
    return { questions: stats.total, segments: [intro, ...sections, outro(stats)] };
  }
  const notice =
    failure === undefined ? UNKNOWN_FAILURE : (FAILURE_NOTICE[failure.kind] ?? UNKNOWN_FAILURE);
  return {
    questions: stats.total,
    segments: [intro, statsSegment(stats), outro(stats)],
    notice,
  };
}

/** 썸네일에 쓰는 글. */
export type Thumbnail = {
  /** 크게 쓰는 제목. 첫 주제 제목이고, 주제가 없으면 정해 둔 문구다. */
  readonly headline: string;
  /** 제목 아래 칩으로 보여 줄 나머지 주제 제목. 최대 3개다. */
  readonly chips: readonly string[];
  /** 질문 수 배지. */
  readonly badge: string;
};

/** 썸네일에 넣는 칩 최대 개수. */
const MAX_CHIPS = 3;

/** 영상 대본에서 유튜브 썸네일 같은 글을 고른다. */
export function thumbnailOf(video: RecapScript): Thumbnail {
  const titles = video.segments
    .filter((segment) => segment.kind === 'topic')
    .map((segment) => segment.title ?? '')
    .filter((title) => title.length > 0);
  const headline = video.questions === 0 ? '오늘은 쉬는 날' : (titles[0] ?? '오늘의 개발 일지');
  return {
    headline,
    chips: titles.slice(1, 1 + MAX_CHIPS),
    badge: `+${video.questions} 질문`,
  };
}
