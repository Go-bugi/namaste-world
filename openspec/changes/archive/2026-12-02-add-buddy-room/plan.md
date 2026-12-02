# Plan

spec-hash: 6dd39d34a5ef276b

## 설계

### 층 배치

| 층 | 파일 | 하는 일 |
| --- | --- | --- |
| core | `src/renderer/src/shared/lib/activity.ts` | 훅 이벤트로 세션 상태 갱신(`applyHookEvent`), 만료(`expireSessions`), 캐릭터 상태 고르기(`activityOf`). 3D 씬과 store가 같이 써서 `shared/lib/`에 둠 |
| core | `src/renderer/src/scene/wallPieces.ts` | 구멍(창문)이 있는 벽을 조각 사각형으로 나누는 계산 |
| store | `src/renderer/src/stores/activityStore.ts` | 세션 상태를 들고 `receive`, `expire` action으로 core를 부름 |
| React | `src/renderer/src/features/hook-activity/useHookActivity.ts` | `api.onHookEvent` 구독과 30초마다 만료 확인 |
| 3D | `src/renderer/src/scene/BuddyScene.tsx`, `Room.tsx`, `pose.ts` | 아이소메트릭 카메라, 방, 캐릭터와 가구, 상태별 클립과 손 들기 자세, 머리 위 말풍선 위치 |
| React | `src/renderer/src/windows/main/App.tsx` | 구독 Hook을 부르고 `BuddyScene`을 lazy로 붙임 |
| 스타일 | `src/renderer/src/assets/main.css` | 말풍선. Safari 13에 없는 flex `gap`, `inset`을 쓰지 않음 |
| 에셋 | `src/renderer/public/models/*.glb`, `.gitattributes` | 캐릭터, 의자, 책상 모델 |

### 타입과 경계

없음. 기존 `HookEvent`(ts-rs)와 `api.onHookEvent`를 그대로 씁니다. Rust 명령, 이벤트, capability가 바뀌지 않습니다.

### 시그니처

```ts
type SessionState = { readonly seenAt: number; readonly waiting: boolean };
type ActiveSessions = Readonly<Record<string, SessionState>>; // 키: `에이전트:세션 ID`
type Activity = 'idle' | 'working' | 'waiting';

/** 이벤트 하나를 반영한다. 바뀐 것이 없으면 같은 값을 돌려준다. (FR-BUDDY-002) */
function applyHookEvent(sessions: ActiveSessions, event: HookEvent): ActiveSessions;
/** 작업 중 5분, 기다림 30분 동안 신호가 없는 세션을 뺀다. 뺀 것이 없으면 같은 값. (FR-BUDDY-004) */
function expireSessions(sessions: ActiveSessions, now: number): ActiveSessions;
/** 기다림 > 작업 중 > 대기 순으로 하나를 고른다. (FR-BUDDY-003) */
function activityOf(sessions: ActiveSessions): Activity;
```

### 결정

- 말풍선은 drei `Html` 대신 Canvas 밖의 DOM으로 두고, `useFrame`에서 머리 위 점을 화면 좌표로 바꿔 `transform`만 옮깁니다. 리렌더 없이 매 프레임 따라가고, `Html`이 따로 만드는 React root 문제를 피합니다.
- 상태가 바뀔 때 말풍선을 `key`로 다시 마운트해 등장 애니메이션을 다시 재생합니다.
- 서 있는 자세는 Alert 클립의 한 프레임을 잘라 씁니다. 모델에 정지 자세 클립이 없기 때문입니다.

### 위험

- [위험] 모델 세 개가 합쳐 약 34MB라 저장소와 앱 크기가 커짐 → 이번에는 그대로 두고, 필요하면 Draco 압축을 따로 다룸
- [위험] `BuddyScene` 청크가 1MB를 넘어 빌드 경고가 남 → 첫 화면과 분리하려고 lazy로 불러오므로 첫 표시에는 영향이 없음

## 작업

### 1. 상태 판정

- [x] 1.1 세션 상태 갱신 `applyHookEvent`와 테스트 (FR-BUDDY-002) — `pnpm test`의 `activity.test.ts`
- [x] 1.2 캐릭터 상태 고르기 `activityOf`와 테스트 (FR-BUDDY-003) — `activity.test.ts`
- [x] 1.3 신호 없는 세션 만료 `expireSessions`와 테스트 (FR-BUDDY-004) — `activity.test.ts`
- [x] 1.4 store와 훅 구독, 30초마다 만료 확인 (FR-BUDDY-002, FR-BUDDY-004) — 앱에서 에이전트에 질문하면 상태가 바뀌는지 확인

### 2. 방과 캐릭터

- [x] 2.1 아이소메트릭 카메라와 방, 창문 벽 조각 계산과 테스트 (FR-BUDDY-001) — `wallPieces.test.ts`, 앱에서 방 바깥이 투명한지 확인
- [x] 2.2 상태별 클립 전환, 의자와 책상, 숨쉬기, 손 들기 자세 (FR-BUDDY-005) — 앱에서 상태마다 동작 확인

### 3. 말풍선

- [x] 3.1 머리를 따라가는 말풍선과 상태별 점, 물음표, 문구 (FR-BUDDY-006) — 앱에서 작업 중과 기다림 말풍선 확인
- [x] 3.2 움직임 줄이기 설정에서 애니메이션 끄기 (FR-BUDDY-007) — `main.css`의 `prefers-reduced-motion`

### 4. 연결

- [x] 4.1 작은 창의 시험용 도형을 `BuddyScene`으로 바꾸기 (FR-BUDDY-001) — `pnpm build`, 앱 실행
