import { useMemo } from 'react';
import { estimateSeconds, formatDuration } from './domain/cues';
import { thumbnailOf, type RecapScript } from './domain/script';

type Props = {
  readonly video: RecapScript;
  /** 썸네일 오른쪽에 넣을 캐릭터 얼굴. 3D 장면이라 창 조립 쪽에서 넘긴다. */
  readonly face: React.ReactNode;
  readonly onOpen: () => void;
};

/** 유튜브 영상 썸네일처럼 꾸민 하루 정리 카드. 누르면 영상 창이 열린다. */
function RecapThumbnail({ video, face, onOpen }: Props): React.JSX.Element {
  const thumbnail = useMemo(() => thumbnailOf(video), [video]);
  const duration = useMemo(() => formatDuration(estimateSeconds(video)), [video]);
  return (
    <div className="recap-thumb-wrap" onPointerDown={(e) => e.stopPropagation()}>
      <div className="recap-thumb-label">오늘의 영상이 올라왔어요</div>
      <button
        type="button"
        className="recap-thumb"
        onClick={onOpen}
        aria-label="하루 정리 영상 보기"
      >
        <span className="recap-thumb-face">{face}</span>
        <span className="recap-thumb-board">
          <span className="recap-thumb-headline">{thumbnail.headline}</span>
          {thumbnail.chips.map((chip) => (
            <span key={chip} className="recap-thumb-chip">
              {chip}
            </span>
          ))}
          <span className="recap-thumb-badge">{thumbnail.badge}</span>
        </span>
        <span className="recap-thumb-duration">{duration}</span>
        <span className="recap-thumb-play" aria-hidden="true">
          ▶
        </span>
      </button>
    </div>
  );
}

export default RecapThumbnail;
