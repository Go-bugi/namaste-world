import { useCallback, useEffect, useState } from 'react';
import type { RecapVideo } from '@renderer/types/bindings/RecapVideo';
import RecapPlayer from './RecapPlayer';
import { createAudio, loadVoice, type Voice } from './voice';

/** 소리 끄기 설정을 브라우저 저장소에 두는 키. */
const MUTED_KEY = 'namaste-recap-muted';

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTED_KEY, muted ? '1' : '0');
  } catch {
    // 저장하지 못해도 이번 실행에는 지장이 없다
  }
}

/**
 * 영상 창의 화면 단계.
 * - preparing: 목소리를 불러오는 중
 * - poster: 소리가 막혀 있어 재생 버튼을 눌러야 한다
 * - playing, ended: 재생 중, 끝남
 */
type Phase = 'preparing' | 'poster' | 'playing' | 'ended';

type Props = { readonly video: RecapVideo };

/** 영상 창의 재생 화면. 목소리를 불러온 뒤 바로 재생하고, 브라우저가 소리를 막으면 재생 버튼을 보여 준다. */
function RecapScreen({ video }: Props): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('preparing');
  const [sound, setSound] = useState<{ audio?: AudioContext; voice?: Voice }>({});
  const [muted, setMuted] = useState(readMuted);

  // 소리 장치와 목소리를 만들고, 창이 닫히면 소리 장치를 닫는다
  useEffect(() => {
    let disposed = false;
    const audio = createAudio();
    const ready = audio === undefined ? Promise.resolve(undefined) : loadVoice(audio);
    void ready.then((voice) => {
      if (disposed) return;
      setSound({
        ...(audio === undefined ? {} : { audio }),
        ...(voice === undefined ? {} : { voice }),
      });
      setPhase(audio === undefined || audio.state === 'running' ? 'playing' : 'poster');
    });
    return () => {
      disposed = true;
      void audio?.close();
    };
  }, []);

  const play = (): void => {
    void sound.audio?.resume();
    setPhase('playing');
  };

  const toggleMute = (): void => {
    setMuted((current) => {
      writeMuted(!current);
      return !current;
    });
  };

  const finish = useCallback(() => {
    // 끝나면 남은 소리가 이어지지 않게 끊는다
    sound.voice?.stop();
    setPhase('ended');
  }, [sound.voice]);

  switch (phase) {
    case 'preparing':
      return <div className="recap-center-note">영상을 불러오는 중…</div>;
    case 'poster':
      return (
        <button type="button" className="recap-play" onClick={play} aria-label="재생">
          ▶
        </button>
      );
    case 'playing':
      return (
        <RecapPlayer
          script={video}
          voice={sound.voice}
          muted={muted}
          onToggleMute={toggleMute}
          onDone={finish}
        />
      );
    case 'ended':
      return (
        <button
          type="button"
          className="recap-play is-replay"
          onClick={play}
          aria-label="다시 보기"
        >
          ↻ 다시 보기
        </button>
      );
  }
}

export default RecapScreen;
