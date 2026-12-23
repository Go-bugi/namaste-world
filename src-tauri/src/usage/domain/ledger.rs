use super::model::{AgentUsage, UsageStatus};
use super::transcript::Response;
use crate::agent::domain::model::AgentKind;
use std::collections::HashSet;

/// 에이전트 하나의 저장하는 합계.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct AgentTotals {
    pub today: u64,
    pub total: u64,
}

/// 저장하는 합계. `day`는 `today`가 가리키는 현지 날짜(`YYYY-MM-DD`)다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Totals {
    pub day: String,
    pub claude: AgentTotals,
    pub codex: AgentTotals,
}

impl Totals {
    /// 아직 센 것이 없는 합계.
    pub fn empty(day: &str) -> Self {
        Self {
            day: day.to_owned(),
            claude: AgentTotals::default(),
            codex: AgentTotals::default(),
        }
    }

    /// 날짜가 `today`와 다르면 오늘 사용량을 0으로 하고 날짜를 바꾼 합계.
    pub fn rolled_to(self, today: &str) -> Self {
        if self.day == today {
            return self;
        }
        let rolled = |totals: AgentTotals| AgentTotals { today: 0, ..totals };
        Self {
            day: today.to_owned(),
            claude: rolled(self.claude),
            codex: rolled(self.codex),
        }
    }

    pub fn of(&self, agent: AgentKind) -> AgentTotals {
        match agent {
            AgentKind::Claude => self.claude,
            AgentKind::Codex => self.codex,
        }
    }

    fn of_mut(&mut self, agent: AgentKind) -> &mut AgentTotals {
        match agent {
            AgentKind::Claude => &mut self.claude,
            AgentKind::Codex => &mut self.codex,
        }
    }
}

/// 한 에이전트에서 이번 실행 동안 본 것. 저장하지 않는다.
#[derive(Debug, Clone, Default)]
struct Seen {
    response_ids: HashSet<String>,
    /// 읽지 못한 기록의 파일 경로나 세션 ID.
    unread: HashSet<String>,
}

/// 이번 실행의 집계 상태. 저장하는 것은 `totals`뿐이다.
#[derive(Debug, Clone)]
pub struct Ledger {
    totals: Totals,
    since_ms: i64,
    claude: Seen,
    codex: Seen,
}

impl Ledger {
    /// `since_ms`는 이번 실행을 시작한 시각이다.
    pub fn new(totals: Totals, since_ms: i64) -> Self {
        Self {
            totals,
            since_ms,
            claude: Seen::default(),
            codex: Seen::default(),
        }
    }

    /// 응답을 더한다. 이미 본 ID는 건너뛴다(에이전트별로, 파일이 달라도 같은 ID면 한 번).
    /// `since_ms`보다 이른 응답은 더하지 않지만 본 것으로 남긴다.
    /// `day_of`는 시각의 현지 날짜다. `today`와 같은 날짜의 응답만 오늘 사용량에 더한다.
    pub fn add(
        &mut self,
        agent: AgentKind,
        responses: Vec<Response>,
        today: &str,
        day_of: impl Fn(i64) -> String,
    ) {
        self.roll_to(today);
        for Response { id, at_ms, tokens } in responses {
            let is_new = self.seen_mut(agent).response_ids.insert(id);
            if !is_new || at_ms < self.since_ms {
                continue;
            }
            let totals = self.totals.of_mut(agent);
            totals.total = totals.total.saturating_add(tokens);
            if day_of(at_ms) == today {
                totals.today = totals.today.saturating_add(tokens);
            }
        }
    }

    /// 날짜가 `today`와 다르면 모든 에이전트의 오늘 사용량을 0으로 하고 날짜를 바꾼다.
    pub fn roll_to(&mut self, today: &str) {
        self.totals = self.totals.clone().rolled_to(today);
    }

    /// `key`(파일 경로나 `Unknown`의 세션 ID)의 기록을 읽지 못했다.
    pub fn mark_unread(&mut self, agent: AgentKind, key: &str) {
        self.seen_mut(agent).unread.insert(key.to_owned());
    }

    /// `key`의 기록을 읽었다. 읽지 못했다는 표시를 지운다.
    pub fn mark_read(&mut self, agent: AgentKind, key: &str) {
        self.seen_mut(agent).unread.remove(key);
    }

    pub fn totals(&self) -> &Totals {
        &self.totals
    }

    pub fn status(&self) -> UsageStatus {
        UsageStatus {
            agents: AgentKind::ALL
                .into_iter()
                .map(|agent| {
                    let AgentTotals { today, total } = self.totals.of(agent);
                    AgentUsage {
                        agent,
                        today,
                        total,
                        has_uncounted: !self.seen(agent).unread.is_empty(),
                    }
                })
                .collect(),
        }
    }

    fn seen(&self, agent: AgentKind) -> &Seen {
        match agent {
            AgentKind::Claude => &self.claude,
            AgentKind::Codex => &self.codex,
        }
    }

    fn seen_mut(&mut self, agent: AgentKind) -> &mut Seen {
        match agent {
            AgentKind::Claude => &mut self.claude,
            AgentKind::Codex => &mut self.codex,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::model::AgentUsage;
    use super::*;
    use proptest::prelude::*;

    const DAY_MS: i64 = 86_400_000;
    const YESTERDAY: &str = "2026-12-22";
    const TODAY: &str = "2026-12-23";
    /// 테스트에서 오늘이 시작하는 시각.
    const MIDNIGHT: i64 = 20_810 * DAY_MS;

    fn day_of(at_ms: i64) -> String {
        if at_ms < MIDNIGHT { YESTERDAY } else { TODAY }.into()
    }

    fn sums(today: u64, total: u64) -> AgentTotals {
        AgentTotals { today, total }
    }

    fn totals(day: &str, claude: AgentTotals, codex: AgentTotals) -> Totals {
        Totals {
            day: day.into(),
            claude,
            codex,
        }
    }

    fn empty(day: &str) -> Totals {
        totals(day, sums(0, 0), sums(0, 0))
    }

    fn response(id: &str, at_ms: i64, tokens: u64) -> Response {
        Response {
            id: id.into(),
            at_ms,
            tokens,
        }
    }

    fn uncounted(ledger: &Ledger) -> Vec<bool> {
        let status = ledger.status();
        status.agents.iter().map(|a| a.has_uncounted).collect()
    }

    #[test]
    fn fr_usage_001_only_responses_after_this_run_started_are_counted() {
        let since = MIDNIGHT + 10_000;
        let before = (0..5).map(|i| response(&format!("old{i}"), since - 1 - i, 100));
        let after = [
            response("new0", since, 30),
            response("new1", since + 1_000, 4),
        ];
        let mut ledger = Ledger::new(empty(TODAY), since);
        ledger.add(
            AgentKind::Claude,
            before.chain(after).collect(),
            TODAY,
            day_of,
        );
        assert_eq!(ledger.totals().claude, sums(34, 34));
    }

    #[test]
    fn fr_usage_001_continues_from_the_saved_total_after_restart() {
        let since = MIDNIGHT + 10_000;
        let saved = totals(TODAY, sums(5_000, 5_000), sums(0, 0));
        let mut ledger = Ledger::new(saved, since);
        let read = vec![
            response("counted_last_run", since - 5_000, 5_000),
            response("new", since + 5_000, 1_000),
        ];
        ledger.add(AgentKind::Claude, read, TODAY, day_of);
        assert_eq!(ledger.totals().claude, sums(6_000, 6_000));
    }

    #[test]
    fn fr_usage_001_agents_are_counted_separately() {
        let mut ledger = Ledger::new(empty(TODAY), MIDNIGHT);
        let same_id = || vec![response("a", MIDNIGHT + 1, 10)];
        ledger.add(AgentKind::Claude, same_id(), TODAY, day_of);
        ledger.add(AgentKind::Codex, same_id(), TODAY, day_of);
        ledger.add(
            AgentKind::Codex,
            vec![response("b", MIDNIGHT + 2, 7)],
            TODAY,
            day_of,
        );
        assert_eq!(ledger.totals(), &totals(TODAY, sums(10, 10), sums(17, 17)));
    }

    #[test]
    fn fr_usage_003_response_repeated_on_three_lines_counts_once() {
        let mut ledger = Ledger::new(empty(TODAY), MIDNIGHT);
        let lines = vec![response("msg_1", MIDNIGHT + 1, 1_502); 3];
        ledger.add(AgentKind::Claude, lines, TODAY, day_of);
        assert_eq!(ledger.totals().claude, sums(1_502, 1_502));
    }

    #[test]
    fn fr_usage_003_old_response_copied_with_a_new_time_is_not_counted() {
        let since = MIDNIGHT + 10_000;
        let mut ledger = Ledger::new(empty(TODAY), since);
        for at_ms in [since - 1, since + 1] {
            let copy = vec![response("a", at_ms, 100)];
            ledger.add(AgentKind::Claude, copy, TODAY, day_of);
        }
        assert_eq!(ledger.totals().claude, sums(0, 0));
    }

    #[test]
    fn fr_usage_004_response_before_midnight_read_after_midnight_is_not_today() {
        let mut ledger = Ledger::new(empty(YESTERDAY), MIDNIGHT - DAY_MS);
        ledger.roll_to(TODAY);
        let late = vec![response("a", MIDNIGHT - 60_000, 1_000)];
        ledger.add(AgentKind::Claude, late, TODAY, day_of);
        assert_eq!(ledger.totals(), &totals(TODAY, sums(0, 1_000), sums(0, 0)));
    }

    #[test]
    fn fr_usage_004_new_day_resets_today_of_every_agent_and_keeps_totals() {
        let saved = totals(YESTERDAY, sums(5_000, 9_000), sums(20, 300));
        let mut ledger = Ledger::new(saved, MIDNIGHT);
        ledger.roll_to(TODAY);
        assert_eq!(
            ledger.totals(),
            &totals(TODAY, sums(0, 9_000), sums(0, 300))
        );
    }

    #[test]
    fn fr_usage_004_same_day_keeps_today() {
        let saved = totals(TODAY, sums(5_000, 9_000), sums(20, 300));
        let mut ledger = Ledger::new(saved.clone(), MIDNIGHT);
        ledger.roll_to(TODAY);
        assert_eq!(ledger.totals(), &saved);
    }

    #[test]
    fn fr_usage_006_mark_belongs_to_one_agent_and_does_not_change_totals() {
        let saved = totals(TODAY, sums(1, 2), sums(3, 4));
        let mut ledger = Ledger::new(saved.clone(), MIDNIGHT);
        assert_eq!(uncounted(&ledger), [false, false]);
        ledger.mark_unread(AgentKind::Codex, "s1");
        assert_eq!(uncounted(&ledger), [false, true]);
        assert_eq!(ledger.totals(), &saved);
    }

    #[test]
    fn fr_usage_006_mark_stays_until_every_unread_key_is_read() {
        let mut ledger = Ledger::new(empty(TODAY), MIDNIGHT);
        for key in ["/a", "/a", "/b"] {
            ledger.mark_unread(AgentKind::Claude, key);
        }
        ledger.mark_read(AgentKind::Claude, "/a");
        assert_eq!(uncounted(&ledger), [true, false]);
        ledger.mark_read(AgentKind::Codex, "/b");
        assert_eq!(uncounted(&ledger), [true, false]);
        ledger.mark_read(AgentKind::Claude, "/b");
        assert_eq!(uncounted(&ledger), [false, false]);
    }

    #[test]
    fn fr_status_005_status_always_has_every_agent_in_order() {
        let saved = totals(TODAY, sums(12_000, 50_000), sums(3_500, 4_000));
        let expected = [
            (AgentKind::Claude, 12_000, 50_000),
            (AgentKind::Codex, 3_500, 4_000),
        ]
        .map(|(agent, today, total)| AgentUsage {
            agent,
            today,
            total,
            has_uncounted: false,
        });
        assert_eq!(Ledger::new(saved, MIDNIGHT).status().agents, expected);
    }

    fn any_responses() -> impl Strategy<Value = Vec<Response>> {
        // ID가 같으면 시각과 토큰도 같다
        prop::collection::vec(0u64..12, 0..30).prop_map(|ids| {
            ids.into_iter()
                .map(|i| {
                    let at_ms = MIDNIGHT + (i as i64 - 6) * 3_600_000;
                    response(&format!("r{i}"), at_ms, i * 100 + 1)
                })
                .collect()
        })
    }

    proptest! {
        #[test]
        fn fr_usage_003_reading_again_or_in_pieces_gives_the_same_totals(
            responses in any_responses(),
            cut in 0usize..30,
        ) {
            let since = MIDNIGHT - 3 * 3_600_000;
            let mut once = Ledger::new(empty(TODAY), since);
            once.add(AgentKind::Claude, responses.clone(), TODAY, day_of);

            let (head, tail) = responses.split_at(cut.min(responses.len()));
            let mut pieces = Ledger::new(empty(TODAY), since);
            for part in [tail, head, &responses] {
                pieces.add(AgentKind::Claude, part.to_vec(), TODAY, day_of);
            }
            prop_assert_eq!(once.totals(), pieces.totals());
            prop_assert!(once.totals().claude.today <= once.totals().claude.total);
        }
    }
}
