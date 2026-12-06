import type { RecapVideo } from '@renderer/types/bindings/RecapVideo';

/** 개발 서버를 브라우저로 열어 Tauri 없이 영상 창을 볼 때 쓰는 예시 영상. */
export const recapSample: RecapVideo = {
  questions: 12,
  segments: [
    { kind: 'intro', lines: ['안녕하세요 여러분, 나마스테!', '오늘 우리가 한 일을 같이 볼까요?'] },
    {
      kind: 'topic',
      title: '퇴근 영상 만들기',
      lines: ['오늘은 퇴근 버튼을 만들었어요.', '누르면 하루를 정리해 줘요!'],
    },
    {
      kind: 'topic',
      title: '웅얼거림 목소리',
      lines: ['자막에 맞춰 귀엽게 웅얼거려요.', '소리도 끌 수 있어요.'],
    },
    { kind: 'outro', lines: ['오늘 질문은 모두 12개였어요.', '구독과 좋아요, 잊지 마세요!'] },
  ],
};
