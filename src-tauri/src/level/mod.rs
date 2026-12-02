//! 훅 이벤트로 경험치를 쌓고 레벨을 계산한다.
//! 점수, 레벨, 진행 상황 파일 형식은 `domain/`, 파일 접근은 `ProgressFs`를 구현한 `platform/`이 맡는다.

pub mod domain;
pub mod store;
