# Plan

spec-hash: 0cb063781760772a

## 설계

### 층 배치

영상 창, 썸네일, 목소리, 3D 스튜디오는 이미 브랜치에 있는 코드를 그대로 쓰고, 요약 소재를 "질문 내용"에서 "세션 대화 기록"으로 바꿉니다. 질문 내용을 모으던 코드는 지웁니다.

| 층 | 파일 | 하는 일 |
| --- | --- | --- |
| core(TS) | `features/recap/domain/sessions.ts`(새, `log.ts`를 대신함) | 훅 이벤트로 세션 활동 모으기, 기간 거르기, 세션 고르기, 요청 만들기, 수치 |
| core(TS) | `features/recap/domain/script.ts` | 세션 요약이나 수치로 영상 대본 만들기, 썸네일 글 |
| core(TS) | `features/recap/domain/cues.ts`, `flow.ts` | 자막 줄과 길이 추정, 퇴근·출근 흐름(지금 코드 유지) |
| shell(React) | `features/recap/useSessionLog.ts`(새, `useRecapLog.ts`를 대신함), `Recap.tsx` | 훅 구독과 세션 모으기, 작은 창의 퇴근 흐름 |
| shell(React) | `features/recap/RecapThumbnail.tsx`, `RecapScreen.tsx`, `RecapPlayer.tsx`, `voice.ts`, `useRecapVideo.ts` | 썸네일, 영상 창 재생, animalese-tts 목소리(지금 코드 유지) |
| 3D | `scene/RecapStudio.tsx`, `scene/buddyLayout.ts`, `stores/recapStageStore.ts` | 앉은 캐릭터 얼굴 구도, 고개 까딱임(지금 코드 유지) |
| 창 조립 | `windows/main/App.tsx`, `windows/recap/`, `recap.html` | 작은 창 위 퇴근 흐름, 영상 창(지금 코드 유지) |
| IO(TS) | `api/index.ts` | `createRecap`의 인자를 `RecapRequest`로 바꿈 |
| core(Rust) | `src-tauri/src/recap/domain/transcript.rs`(새) | Claude 대화 기록 jsonl에서 기간 안의 대화 뽑기 |
| core(Rust) | `recap/domain/prompt.rs`, `parse.rs`, `model.rs` | 세션별 프롬프트 조립과 예산, 세션별 요약 해석, 주고받는 타입 |
| 로직(Rust) | `recap/summarize.rs`, `recap/host.rs` | 기록 읽기 → 뽑기 → CLI 실행 → 해석. 파일 읽기와 CLI 실행은 `RecapHost` trait |
| platform | `platform/macos.rs`, `platform/windows.rs`, `platform/mod.rs` | `RecapHost::read_transcript` 구현 추가 |
| shell(Rust) | `commands/recap.rs`, `window/recap.rs`, `placement.rs` | 요약 명령 인자 변경. 영상 창과 옆자리 계산(지금 코드 유지) |

`domain/` 파일은 React, zustand, three, Tauri, `api/`를 import하지 않습니다. Rust 로직 모듈 `recap`은 `tauri`를 import하지 않습니다.

### 타입과 경계

ts-rs로 내보내는 타입(`recap/domain/model.rs`). `RecapPrompt`, `RecapTopic`은 지웁니다.

```rust
/// 영상에 넣을 세션 하나. renderer가 훅 이벤트로 모아 고른 것이다.
#[derive(Deserialize, TS)] #[serde(rename_all = "camelCase")]
pub struct RecapSessionRef {
    pub agent: AgentKind,
    pub session_id: String,
    #[ts(optional)] #[serde(default)] pub transcript_path: Option<String>,
    #[ts(optional)] #[serde(default)] pub folder: Option<String>,
    pub questions: u32,
}

/// 요약 요청. since, until은 기간의 시작과 끝(UTC ISO 8601, `Date.prototype.toISOString` 형식).
#[derive(Deserialize, TS)] #[serde(rename_all = "camelCase")]
pub struct RecapRequest { pub sessions: Vec<RecapSessionRef>, pub since: String, pub until: String }

/// 세션 하나의 요약.
#[derive(Serialize, TS)] #[serde(rename_all = "camelCase")]
pub struct RecapSessionSummary {
    pub session_id: String,
    /// 작업 유형. 예: 버그 수정, 기능 개발
    pub work_type: String,
    /// 한 일. 2줄
    pub done: Vec<String>,
    /// 어려웠던 점. 1줄
    pub difficulty: String,
}

#[derive(Serialize, TS)]
pub struct RecapSummary { pub sessions: Vec<RecapSessionSummary> }

// RecapError에 추가
/// 영상에 넣을 세션의 대화 기록을 하나도 읽지 못했다. CLI를 실행하지 않았다.
NoTranscript,
```

Rust 명령: `create_recap(request: RecapRequest) -> Result<RecapSummary, RecapError>`. 나머지 명령(`open_recap_video`, `recap_video`), 이벤트(`recap-video`, `recap-closed`), capability(`recap.json`)는 바뀌지 않습니다.

### 시그니처

**TS core** `features/recap/domain/sessions.ts`

```ts
/** 기간 안에서 활동한 세션 하나. 키는 agent와 sessionId의 조합이다. */
export type SessionActivity = {
  readonly agent: AgentKind;
  readonly sessionId: string;
  /** 훅 입력의 transcript_path. 없으면 undefined */
  readonly transcriptPath?: string;
  /** cwd의 마지막 폴더 이름 */
  readonly folder?: string;
  readonly questions: number;
  /** 처음과 마지막 질문을 받은 시각(Unix ms) */
  readonly firstAt: number;
  readonly lastAt: number;
};

export type SessionLog = { readonly since: number; readonly sessions: readonly SessionActivity[] };

export const RECAP_PERIOD_MS: number; // 7일
export const MAX_SECTIONS: number; // 3

export function emptyLog(since: number): SessionLog;

/**
 * 질문 제출 이벤트(`UserPromptSubmit`)면 그 세션의 질문 수를 1 늘리고 lastAt, transcriptPath, folder를 갱신한다.
 * 처음 보는 세션이면 새로 넣는다. sessionId가 없거나 다른 이벤트면 log를 그대로 돌려준다.
 * transcriptPath는 payload의 `transcript_path` 문자열이다.
 */
export function recordEvent(log: SessionLog, event: HookEvent): SessionLog;

/** now 기준 lastAt이 7일 안이고 now 이하인 세션. */
export function activeSessions(log: SessionLog, now: number): readonly SessionActivity[];

/** 질문 수가 많은 순, 같으면 lastAt이 늦은 순으로 max개(FR-RECAP-011). */
export function pickSessions(sessions: readonly SessionActivity[], max?: number): readonly SessionActivity[];

/** 고른 세션으로 요약 요청을 만든다. since, until은 Unix ms이고 ISO 문자열로 바꾼다. */
export function toRecapRequest(picked: readonly SessionActivity[], since: number, until: number): RecapRequest;

/** 기간 전체의 질문 수와 폴더별 질문 수(많은 순, 같으면 이름순). */
export function recapStats(sessions: readonly SessionActivity[]): RecapStats;

/** until에 퇴근이나 출근을 했다. 모은 세션을 비우고 until부터 새 기간을 시작한다. */
export function closePeriod(log: SessionLog, until: number): SessionLog;
```

**TS core** `features/recap/domain/script.ts` (바뀌는 것만)

```ts
/**
 * 영상 대본. 질문이 0개면 쉬는 날 영상.
 * summary가 있으면 picked 순서대로 세션 섹션을 만든다. 제목은 `${workType} · ${folder ?? '작업'}`, 자막은 done 2줄과 difficulty 1줄.
 * summary에 없는 세션은 섹션을 만들지 않는다. 섹션이 하나도 없거나 summary가 없으면 수치 섹션과 failure에 맞는 안내를 넣는다.
 * failure.kind가 noTranscript면 "읽을 수 있는 대화 기록이 없어 수치만 보여 줘요".
 */
export function buildScript(
  stats: RecapStats,
  picked: readonly SessionActivity[],
  summary?: RecapSummary,
  failure?: RecapFailure,
): RecapScript;
```

**Rust core** `recap/domain/transcript.rs`

```rust
/// 대화 기록에서 뽑은 도구 문제. 결과 본문은 담지 않는다.
pub enum ToolTrouble { Failed { tool: String }, Denied { tool: String } }

/// 질문 하나와 그 뒤의 답변, 도구 문제.
pub struct Turn {
    /// 질문 줄의 timestamp(ISO 8601)
    pub at: String,
    pub question: String,
    /// 텍스트 답변을 이어 붙인 것
    pub answer: String,
    pub troubles: Vec<ToolTrouble>,
}

/// Claude Code 대화 기록(jsonl 전체)에서 since 이상 until 이하인 줄만 보고 질문 단위로 묶는다.
/// - 해석할 수 없는 줄, `isSidechain: true`, `isMeta: true` 줄은 건너뛴다.
/// - 사용자 줄의 텍스트(문자열이거나 text 블록)가 질문이다. `<`로 시작하는 명령·시스템 줄은 질문이 아니다.
/// - 어시스턴트 줄의 text 블록만 답변에 붙인다. thinking, tool_use 블록은 넣지 않는다.
/// - tool_result 블록이 `is_error: true`면 tool_use_id로 찾은 도구 이름으로 문제를 남긴다.
///   결과 문장이 거부 표시(`DENIAL_MARKERS`)를 담으면 Denied, 아니면 Failed다.
/// - 첫 질문 전의 답변과 문제는 버린다.
/// timestamp 비교는 같은 형식(UTC, `Z`)의 ISO 문자열 사전순 비교다.
pub fn turns_in(jsonl: &str, since: &str, until: &str) -> Vec<Turn>
```

**Rust core** `recap/domain/prompt.rs`

```rust
/// 프롬프트에 넣는 전체 글자 수 상한(FR-RECAP-004).
pub const PROMPT_BUDGET: usize = 20_000;
/// 턴마다 답변 글자 수 상한.
pub const ANSWER_LIMIT: usize = 400;
/// 턴마다 질문 글자 수 상한. 붙여 넣은 긴 질문이 예산을 다 쓰지 않게 한다.
pub const QUESTION_LIMIT: usize = 400;

pub struct SessionInput { pub session: RecapSessionRef, pub turns: Vec<Turn> }

/// 세션별 대화로 요약 프롬프트를 만든다. 세션마다 `## 세션 <id> (폴더 <folder>, 질문 <n>개)` 아래에
/// 턴마다 `[질문]`, `[답변]`(ANSWER_LIMIT자), `[막힘] <도구> 실패|거부` 줄을 쓴다.
/// 턴 줄의 합이 budget을 넘으면 모든 세션을 통틀어 at이 가장 이른 턴부터 뺀다. 턴이 모두 빠진 세션도 머리글은 남긴다.
pub fn build_prompt(inputs: &[SessionInput], budget: usize) -> String
```

**Rust core** `recap/domain/parse.rs`

```rust
/// 응답에서 `{"sessions":[{"id","workType","done":[..],"difficulty"}]}`를 찾아 읽는다.
/// - id가 known_ids에 없으면 버린다. 같은 id가 두 번이면 앞의 것만 쓴다.
/// - workType이 비면 버린다. done은 빈 줄을 빼고 2줄까지, 한 줄도 없으면 버린다.
/// - difficulty가 비면 `NO_DIFFICULTY`("막힌 곳 없이 진행했어요")를 쓴다.
/// - 글자 수 상한(작업 유형 12자, 줄 60자)을 넘으면 자르고 `…`를 붙인다.
/// 남는 세션이 없으면 None.
pub fn summary_from_text(text: &str, known_ids: &[&str]) -> Option<RecapSummary>
```

`claude_result`, `claude_error`는 그대로 둡니다.

**Rust 로직** `recap/host.rs`, `recap/summarize.rs`

```rust
pub trait RecapHost: Sync {
    /// 대화 기록 파일 전체. 없거나 읽지 못하면 None. 지금 OS에서 열 수 없는 경로(Windows의 WSL 경로 등)도 None.
    fn read_transcript(&self, path: &str) -> impl Future<Output = Option<String>> + Send;
    fn summarize(&self, agent, environment, path, model, prompt) -> impl Future<Output = Option<CliOutput>> + Send; // 지금 그대로
}

/// 요청의 Claude 세션마다 기록을 읽고 turns_in으로 뽑는다. 턴이 하나라도 있는 세션이 없으면 NoTranscript(CLI 실행 없음).
/// 있으면 build_prompt → CLI 실행(limit) → summary_from_text(요청의 세션 ID들).
/// 에러: 시간 초과 Timeout, 띄우지 못함 SpawnFailed, 해석 실패 BadOutput.
pub async fn summarize(
    host: &impl RecapHost, agent: AgentKind, environment: &Environment, path: &str, model: &str,
    request: &RecapRequest, limit: Duration,
) -> Result<RecapSummary, RecapError>
```

이미 있는 core도 테스트 대상입니다: `cues.ts`(`toCues`, `pauseAfter`, `estimateSeconds`, `formatDuration`), `flow.ts`(`recapReducer`), `script.ts`(`thumbnailOf`), Rust `placement::beside_rect`, `recap::host::recap_args`.

### 결정

- **세션 목록은 renderer가 모읍니다.** 훅 이벤트는 이미 작은 창에 오고(`useHookActivity`와 같은 구독), 출근·퇴근 기간도 renderer 흐름이 정하므로 같은 곳에 둡니다. Rust `state.rs`에 두면 기간 경계를 두 곳에서 맞춰야 합니다.
- **고르기는 TS, 읽기는 Rust.** 고른 세션(최대 3개)만 Rust로 넘겨 읽을 파일과 프롬프트를 줄입니다. 수치 영상에 쓰는 전체 질문 수는 TS가 가진 목록으로 셉니다.
- **기간 경계는 ISO 문자열로 넘깁니다.** Claude 기록의 `timestamp`가 UTC ISO 형식이라 같은 형식끼리 사전순 비교하면 됩니다. 날짜 파싱 crate를 늘리지 않습니다.
- **거부 판정은 결과 문장의 표시로 합니다.** Claude 기록에는 거부 여부 필드가 따로 없어, 사용자 거부와 훅 차단 때 Claude Code가 쓰는 문장 조각(`DENIAL_MARKERS`)을 찾습니다. 문장은 판정에만 쓰고 프롬프트에 넣지 않습니다.
- **파일 읽기도 `RecapHost`로.** 읽은 내용으로 계산이 달라지는 IO라 AGENTS.md 규칙대로 trait으로 받고, 테스트는 가짜 구현으로 합니다.
- **기간을 닫을 때 세션을 비웁니다.** 요약을 기다리는 사이 들어온 질문은 다음 기간에 넣지 않습니다. 그 사이는 짧고, 세션별 질문 시각을 따로 기억하지 않아도 됩니다.
- **영상 길이(SC-RECAP-002).** 실제 목소리로 글자 하나에 드는 시간을 앱에서 재고, `LINE_HOLD_MS`, `SEGMENT_GAP_MS`, 목소리 `speed`를 맞춰 가장 긴 영상이 60초 안에 끝나게 합니다. `estimateSeconds`의 글자당 시간도 잰 값으로 바꿉니다.

### 위험

- [Claude Code 버전에 따라 jsonl 형식이 바뀜] → 모르는 줄과 필드는 건너뛰고, 턴이 하나도 없으면 NoTranscript로 수치 영상을 보여 줍니다. 테스트에 이 저장소에서 본 줄 모양을 줄인 예시를 씁니다.
- [거부 문장 조각이 바뀌어 거부가 실패로 셈] → 영상 문구가 "실패"로 바뀔 뿐 동작은 이어집니다. 조각은 상수 하나에 모아 고치기 쉽게 합니다.
- [대화 기록이 수십 MB] → 파일 전체를 한 번 읽고 줄 단위로 거르며, 뽑은 뒤에는 예산으로 자릅니다. 읽기는 비동기라 화면이 멈추지 않습니다.
- [프롬프트가 커져 120초를 넘김] → 예산 20,000자로 막고, 넘으면 SC-RECAP-001대로 수치 영상으로 넘어갑니다.
- [요약에 비밀값이 섞임] → 도구 결과 본문과 파일 내용은 뽑지 않고, 지시문에서 비밀값을 넣지 말라고 합니다. 질문과 답변에 사용자가 직접 쓴 값은 남을 수 있어 같은 CLI에만 넘깁니다.

## 작업

### 1. Rust: 대화 기록 해석과 요약

- [x] 1.1 `model.rs`를 위 타입으로 바꾸고(`RecapPrompt`, `RecapTopic` 삭제, `NoTranscript` 추가) `pnpm test:rust`로 bindings를 다시 만든다. 지운 타입의 bindings 파일도 지운다 (FR-RECAP-004, FR-RECAP-006)
- [x] 1.2 `transcript.rs`의 `turns_in`과 테스트: 기간 거르기, 서브에이전트·메타 줄 제외, thinking·tool_use·도구 결과 본문 제외, 실패와 거부 구분, 깨진 줄 건너뛰기. `cargo test`로 확인 (FR-RECAP-003, FR-RECAP-017)
- [x] 1.3 `prompt.rs`의 `build_prompt`와 테스트: 세션 머리글, 답변 400자, 예산 20,000자를 넘으면 오래된 턴부터 빼기 (FR-RECAP-004)
- [x] 1.4 `parse.rs`의 `summary_from_text`와 테스트: 모르는 id 버림, done 2줄, 빈 difficulty 기본 문장, 글자 수 자르기 (FR-RECAP-004, FR-RECAP-011)
- [x] 1.5 `RecapHost::read_transcript`를 추가하고 `summarize`를 새 흐름으로 바꾼다. 가짜 host 테스트: 기록 없음 → NoTranscript이고 CLI를 부르지 않음, Codex 세션은 읽지 않음, 시간 초과, 실행 실패, 해석 실패 (FR-RECAP-003, FR-RECAP-004, FR-RECAP-006, SC-RECAP-001)
- [x] 1.6 macOS, Windows, 지원하지 않는 OS의 `read_transcript` 구현. Windows는 `/`로 시작하는 WSL 경로면 None. `pnpm lint:rust`로 확인 (FR-RECAP-003)
- [ ] 1.7 `create_recap`의 인자를 `RecapRequest`로 바꾼다. 앱에서 질문 몇 개 뒤 퇴근해 요약이 오는지 확인 (FR-RECAP-004)
- [x] 1.8 이미 있는 `beside_rect`, `recap_args` 테스트가 스펙과 맞는지 확인하고 부족하면 보탠다 (FR-RECAP-010, FR-RECAP-004)

### 2. TS core: 세션 모으기와 대본

- [x] 2.1 `sessions.ts`와 테스트: `recordEvent`, `activeSessions`(7일), `pickSessions`(질문 수, 늦은 활동 순, 3개), `toRecapRequest`, `recapStats`, `closePeriod`. `pnpm test`로 확인 (FR-RECAP-002, FR-RECAP-011, FR-RECAP-016)
- [x] 2.2 `script.ts`의 `buildScript`를 세션 요약용으로 바꾸고 테스트: 섹션 제목에 작업 유형, 자막 3줄 순서, 요약에 없는 세션 제외, noTranscript 안내, 쉬는 날 (FR-RECAP-005, FR-RECAP-006, FR-RECAP-007, FR-RECAP-011)
- [x] 2.3 `cues.ts`, `flow.ts`, `thumbnailOf` 테스트가 스펙과 맞는지 확인하고 부족하면 보탠다 (FR-RECAP-008, FR-RECAP-009, FR-RECAP-015, FR-RECAP-016)
- [x] 2.4 질문 내용을 모으던 `log.ts`, `log.test.ts`를 지운다. `pnpm typecheck`로 남은 참조가 없는지 확인 (FR-RECAP-002)

### 3. shell 연결

- [x] 3.1 `useSessionLog.ts`(`useRecapLog.ts`를 대신함)와 `api.createRecap(request)`로 바꾸고 `Recap.tsx`의 퇴근에서 고르기 → 요청 → 대본을 잇는다. 취소한 뒤 늦게 온 결과는 버린다 (FR-RECAP-002, FR-RECAP-008)
- [x] 3.2 앱에서 목소리로 글자 하나에 드는 시간을 재고, 가장 긴 대본(3섹션 × 3줄 × 35자)이 60초 안에 끝나도록 쉬는 시간과 목소리 빠르기, `estimateSeconds`를 맞춘다. 맞춘 값으로 `estimateSeconds` 테스트를 둔다 (SC-RECAP-002, FR-RECAP-012)
- [ ] 3.3 영상 창 동작을 앱에서 확인한다: 작은 창 옆 배치, 고개 까딱임, 소리 끄기, 건너뛰기, 다시 보기, 소리가 막혔을 때 재생 버튼 (FR-RECAP-010, FR-RECAP-012, FR-RECAP-013, FR-RECAP-014)
- [ ] 3.4 요약을 마친 뒤 앱 데이터 폴더와 임시 폴더에 대화 내용이 든 파일이 없는지 확인한다 (FR-RECAP-017)

### 4. 사용자에게 보이는 연결

- [ ] 4.1 작은 창의 퇴근 버튼(커서를 올릴 때만), 썸네일, 영상 창을 닫으면 가운데 출근 버튼, 출근하면 새 기간이 이어지는지 앱에서 처음부터 끝까지 확인한다 (FR-RECAP-001, FR-RECAP-009, FR-RECAP-015, FR-RECAP-016)
- [x] 4.2 PR CI와 같은 검사를 돌린다: `pnpm format:check`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check:rust`, `pnpm lint:rust`, `pnpm test:rust`, `pnpm sdd:check` (FR-RECAP-001)
