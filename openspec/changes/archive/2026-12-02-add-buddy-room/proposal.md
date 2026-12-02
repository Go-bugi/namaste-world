# Proposal

## Why

작은 창에는 아직 시험용 도형만 돌고 있어서, 에이전트가 일하는지, 사용자 대답을 기다리는지 창만 보고 알 수 없습니다. 훅 이벤트로 에이전트 상태를 판정하고, 방 안의 캐릭터가 그 상태를 동작과 말풍선으로 보여 주게 합니다.

## What Changes

- 작은 창의 시험용 도형을 아이소메트릭 방과 캐릭터로 바꿉니다. 방 바깥은 투명해 창 뒤의 화면이 비쳐 보입니다.
- 받은 훅 이벤트로 세션마다 상태(작업 중, 사용자 대답 기다림)를 판정하고, 여러 세션을 합쳐 캐릭터 상태 하나(대기, 작업 중, 기다림)를 정합니다.
- 끝 신호를 받지 못한 세션은 일정 시간 신호가 없으면 끝난 것으로 봅니다.
- 캐릭터는 대기 중에 서서 숨 쉬고, 작업 중에는 의자에 앉아 책상 앞에서 일하고, 사용자 대답을 기다릴 때는 앉은 채 손을 흔들며 정면을 봅니다.
- 작업 중과 기다림에는 머리 위에 문구가 있는 말풍선을 띄웁니다. 대기 중에는 띄우지 않습니다.

## Capabilities

### New Capabilities

- `buddy`: 작은 창의 방과 캐릭터, 훅 이벤트로 정하는 캐릭터 상태, 상태별 동작과 말풍선

### Modified Capabilities

없음

## Impact

- `src/renderer/src/shared/lib/activity.ts`(core): 훅 이벤트로 세션 상태를 갱신하고 만료하고 캐릭터 상태를 고르는 계산
- `src/renderer/src/stores/activityStore.ts`(store), `features/hook-activity/useHookActivity.ts`(구독)
- `src/renderer/src/scene/`(3D): `BuddyScene.tsx`, `Room.tsx`, `pose.ts`, `wallPieces.ts`. 시험용 `TestScene.tsx`는 지움
- `src/renderer/src/windows/main/App.tsx`, `assets/main.css`
- `src/renderer/public/models/`: `buddy.glb`, `chair.glb`, `desk.glb`. `.gitattributes`에 `*.glb binary` 추가
- Rust와 IPC 타입은 바뀌지 않습니다. 훅 이벤트는 기존 `FR-HOOK-009`로 받습니다.
