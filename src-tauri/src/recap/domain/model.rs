use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::agent::domain::model::AgentKind;

/// 영상에 넣을 세션 하나. renderer가 훅 이벤트로 모아 고른 것이다.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapSessionRef {
    pub agent: AgentKind,
    pub session_id: String,
    /// 훅 입력의 `transcript_path`. 대화 기록 파일 경로다.
    #[ts(optional)]
    #[serde(default)]
    pub transcript_path: Option<String>,
    /// 작업 폴더의 마지막 이름.
    #[ts(optional)]
    #[serde(default)]
    pub folder: Option<String>,
    /// 기간 안의 질문 수.
    pub questions: u32,
}

/// 요약 요청. `since`, `until`은 기간의 시작과 끝이고 UTC ISO 8601(`Date.prototype.toISOString` 형식)이다.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapRequest {
    pub sessions: Vec<RecapSessionRef>,
    pub since: String,
    pub until: String,
}

/// 세션 하나의 요약.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapSessionSummary {
    pub session_id: String,
    /// 작업 유형. 예: 버그 수정, 기능 개발
    pub work_type: String,
    /// 한 일. 2줄이다.
    pub done: Vec<String>,
    /// 어려웠던 점. 1줄이다.
    pub difficulty: String,
}

/// CLI가 만든 세션별 요약.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapSummary {
    pub sessions: Vec<RecapSessionSummary>,
}

/// 요약을 받지 못한 이유. renderer는 이때 질문 수와 폴더별 수치만으로 영상을 만든다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum RecapError {
    /// 시작 설정에서 고른 에이전트가 없다.
    NoSelection,
    /// 고른 에이전트가 보관한 감지 결과에 설치됨으로 없다.
    NotInstalled,
    /// 영상에 넣을 세션의 대화 기록을 하나도 읽지 못했다. CLI를 실행하지 않았다.
    NoTranscript,
    /// CLI를 띄우지 못했다.
    SpawnFailed,
    /// 상한 시간 안에 끝나지 않았다.
    Timeout,
    /// CLI가 끝났지만 요약 JSON을 찾지 못했다. `detail`은 stderr나 stdout 앞부분이다.
    BadOutput { detail: String },
}

/// 영상의 한 부분.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum RecapSegmentKind {
    Intro,
    Topic,
    Outro,
}

/// 영상의 한 부분과 그 부분에서 차례로 보여 줄 자막.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapSegment {
    pub kind: RecapSegmentKind,
    /// 주제 섹션의 제목. 인트로와 아웃트로에는 없다.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub lines: Vec<String>,
}

/// 하루 정리 영상 대본. 작은 창이 만들어 영상 창에 넘긴다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RecapVideo {
    /// 인트로, 주제 섹션, 아웃트로 순서다.
    pub segments: Vec<RecapSegment>,
    /// 그 기간의 질문 수.
    pub questions: u32,
    /// 요약을 받지 못해 수치만 보여 줄 때 띄우는 안내.
    #[ts(optional)]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
}
