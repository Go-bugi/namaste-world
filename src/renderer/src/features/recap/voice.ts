import {
  AnimaleseEngine,
  KoreanAnalyzer,
  PitchManager,
  WebSampler,
  type SpriteMap,
} from 'animalese-tts';

/** 자막을 읽는 목소리. */
export type Voice = {
  /**
   * `text`를 웅얼거리며 읽는다. 글자 소리가 날 때마다 지금까지 읽은 글자를 `onText`로 넘긴다.
   * `cancel.cancelled`가 true가 되면 남은 글자를 읽지 않고 끝낸다.
   */
  readonly speak: (
    text: string,
    onText: (shown: string) => void,
    cancel: { readonly cancelled: boolean },
  ) => Promise<void>;
  readonly setMuted: (muted: boolean) => void;
  /** 예약해 둔 글자 소리를 모두 끊는다. 건너뛰기, 끝, 다시 시작할 때 남은 소리가 이어지지 않게 한다. */
  readonly stop: () => void;
  readonly close: () => void;
};

/** 앱 안의 한국어 음성 샘플. animalese-tts(MIT)의 `docs/sounds`에서 가져왔다. */
const SPRITE_WAV = './sounds/korean-sprite.wav';
const SPRITE_MAP = './sounds/korean-sprite.json';

/** 진행자 목소리. 높이는 기본(1.5)보다 조금 낮추고, 빠르기는 기본 그대로다. */
const VOICE_EFFECT = { pitch: 1.3, speed: 4.0, randomness: 0.12 };
const VOLUME = 0.8;

type AudioContextClass = typeof AudioContext;

/** 오래된 WebKit은 접두사가 붙은 이름만 있다. */
function audioContextClass(): AudioContextClass | undefined {
  const w = window as unknown as {
    AudioContext?: AudioContextClass;
    webkitAudioContext?: AudioContextClass;
  };
  return w.AudioContext ?? w.webkitAudioContext;
}

/** ms만큼 기다린다. 음수면 바로 끝난다. */
export const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/**
 * 소리 장치. WebKit이 소리를 막지 않도록 사용자 클릭 안에서 만든다.
 * Web Audio가 없으면 undefined다.
 */
export function createAudio(): AudioContext | undefined {
  const Context = audioContextClass();
  if (Context === undefined) return undefined;
  const ctx = new Context();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/**
 * 음성 샘플을 읽어 목소리를 만든다. 샘플을 읽지 못하면 undefined이고, 그때는 소리 없이 자막만 찍는다.
 * 글자 소리를 끊김 없이 이어 붙이도록 각 소리의 재생 시각을 미리 잡고, 그 소리가 시작될 때 글자를 보여 준다.
 */
export async function loadVoice(ctx: AudioContext): Promise<Voice | undefined> {
  try {
    const response = await fetch(SPRITE_MAP);
    if (!response.ok) return undefined;
    const sprites = (await response.json()) as SpriteMap;
    const sampler = new WebSampler(SPRITE_WAV, sprites);
    const engine = new AnimaleseEngine({
      analyzer: new KoreanAnalyzer(),
      sampler,
      effect: new PitchManager(VOICE_EFFECT),
    });
    await engine.load();
    const sampleRate = sampler.sampleRate ?? ctx.sampleRate;
    const gain = ctx.createGain();
    gain.gain.value = VOLUME;
    gain.connect(ctx.destination);

    // 예약했지만 아직 끝나지 않은 글자 소리
    const scheduled = new Set<AudioBufferSourceNode>();
    const stop = (): void => {
      for (const source of scheduled) {
        try {
          source.stop();
        } catch {
          // 이미 끝난 소리는 멈출 것이 없다
        }
        source.disconnect();
      }
      scheduled.clear();
    };

    const speak: Voice['speak'] = async (text, onText, cancel) => {
      let shown = '';
      let end = ctx.currentTime;
      for await (const output of engine.synthesize(text).speak()) {
        if (cancel.cancelled) {
          stop();
          return;
        }
        const samples = output.buffer;
        if (samples.length > 0 && samples instanceof Float32Array) {
          const buffer = ctx.createBuffer(1, samples.length, sampleRate);
          buffer.getChannelData(0).set(samples);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(gain);
          scheduled.add(source);
          source.onended = () => {
            scheduled.delete(source);
            source.disconnect();
          };
          const startAt = Math.max(end, ctx.currentTime);
          source.start(startAt);
          end = startAt + buffer.duration;
          // 이 글자 소리가 시작될 때 글자를 보여 준다
          await wait((startAt - ctx.currentTime) * 1000);
          if (cancel.cancelled) {
            stop();
            return;
          }
        }
        shown += output.char;
        if (!cancel.cancelled) onText(shown);
      }
      // 마지막 글자 소리가 끝날 때까지 기다린다
      await wait((end - ctx.currentTime) * 1000);
      if (cancel.cancelled) {
        stop();
        return;
      }
      if (shown !== text) onText(text);
    };

    return {
      speak,
      setMuted: (muted) => {
        gain.gain.value = muted ? 0 : VOLUME;
      },
      stop,
      close: () => {
        stop();
        gain.disconnect();
      },
    };
  } catch (e) {
    console.warn('목소리를 불러오지 못했습니다', e);
    return undefined;
  }
}

/** 목소리 없이 글자를 일정한 간격으로 찍는다. */
export async function typeSilently(
  text: string,
  charMs: number,
  onText: (shown: string) => void,
  cancel: { readonly cancelled: boolean },
): Promise<void> {
  const chars = Array.from(text);
  for (let i = 1; i <= chars.length; i += 1) {
    await wait(charMs);
    if (cancel.cancelled) return;
    onText(chars.slice(0, i).join(''));
  }
}
