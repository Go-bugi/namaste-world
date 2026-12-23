use crate::agent::domain::model::AgentKind;
use serde::Serialize;
use ts_rs::TS;

/// 에이전트 하나의 토큰 사용량.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AgentUsage {
    pub agent: AgentKind,
    pub today: u64,
    pub total: u64,
    /// 이번 실행에서 읽지 못한 기록이 있다.
    pub has_uncounted: bool,
}

/// 모든 에이전트의 사용량. `AgentKind::ALL` 순서로 항상 하나씩 있다.
/// `usage_status` 명령의 반환값이자 `usage-changed` 이벤트의 payload다.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export)]
pub struct UsageStatus {
    pub agents: Vec<AgentUsage>,
}
