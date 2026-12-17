import { useEffect, useMemo, useState } from 'react';
import { useRecapStageStore } from '@renderer/stores/recapStageStore';
import { SILENT_CHAR_MS, pauseAfter, toCues } from './domain/cues';
import type { RecapScript } from './domain/script';
import { typeSilently, wait, type Voice } from './voice';

type Props = {
  readonly script: RecapScript;
  /** 자막을 읽을 목소리. 없으면 소리 없이 자막만 찍는다. */
  readonly voice: Voice | undefined;
  readonly muted: boolean;
  readonly onToggleMute: () => void;
  /** 끝까지 봤거나 건너뛰었다. 바뀌면 재생이 처음부터 다시 시작하므로 고정된 함수를 넘긴다. */
  readonly onDone: () => void;
};

type View = { readonly index: number; readonly text: string };

/**
 * 하루 정리 영상의 자막과 조작. 자막이 목소리에 맞춰 한 글자씩 찍힌다(D-08, D-10).
 * 읽는 중인지는 `recapStageStore`로 3D 쪽에 알려 캐릭터가 고개를 까딱이게 한다.
 */
function RecapPlayer({ script, voice, muted, onToggleMute, onDone }: Props): React.JSX.Element {
  const cues = useMemo(() => toCues(script), [script]);
  const [view, setView] = useState<View>({ index: 0, text: '' });

  useEffect(() => {
    voice?.setMuted(muted);
  }, [voice, muted]);

  useEffect(() => {
    const cancel = { cancelled: false };
    const { setTalking } = useRecapStageStore.getState();

    const play = async (): Promise<void> => {
      for (let index = 0; index < cues.length; index += 1) {
        const cue = cues[index];
        if (cue === undefined) continue;
        setView({ index, text: '' });
        const show = (text: string): void => setView({ index, text });
        setTalking(true);
        if (voice === undefined) await typeSilently(cue.text, SILENT_CHAR_MS, show, cancel);
        else await voice.speak(cue.text, show, cancel);
        setTalking(false);
        if (cancel.cancelled) return;
        await wait(pauseAfter(cues, index));
        if (cancel.cancelled) return;
      }
      onDone();
    };
    void play();

    return () => {
      cancel.cancelled = true;
      // 건너뛰었거나 끝났을 때 이미 예약된 글자 소리까지 끊는다
      voice?.stop();
      setTalking(false);
    };
  }, [cues, voice, onDone]);

  const cue = cues[view.index];
  const segment = cue?.segment ?? 0;

  return (
    <div className="recap-overlay" onPointerDown={(e) => e.stopPropagation()}>
      <div className="recap-topbar">
        <span className="recap-live">● LIVE</span>
        <span className="recap-progress">
          {script.segments.map((_segment, i) => (
            <span key={i} className={i <= segment ? 'recap-dot is-done' : 'recap-dot'} />
          ))}
        </span>
        <button
          type="button"
          className="recap-icon-button"
          onClick={onToggleMute}
          aria-label={muted ? '소리 켜기' : '소리 끄기'}
        >
          {muted ? '🔇' : '🔊'}
        </button>
        <button type="button" className="recap-icon-button" onClick={onDone} aria-label="건너뛰기">
          ⏭
        </button>
      </div>
      <div className="recap-caption">
        {cue?.title === undefined ? null : <div className="recap-title">{cue.title}</div>}
        <div className="recap-subtitle">{view.text}</div>
        {script.notice === undefined ? null : <div className="recap-notice">{script.notice}</div>}
      </div>
    </div>
  );
}

export default RecapPlayer;
