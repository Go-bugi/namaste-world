//! 하루 정리 영상에 쓸 요약을 고른 에이전트의 CLI에 비대화 모드로 묻는다.
//! 프롬프트 조립과 응답 해석은 `domain/`, CLI 실행은 `RecapHost`를 구현한 `platform/`이 맡는다.

pub mod domain;
pub mod host;
pub mod summarize;
