# Proposal

## Why

터미널용 CLI가 없는 사용자는 시작 설정을 끝낼 수 없습니다. 설치된 에이전트가 없으면 감지 단계에서 막히는데 설치 방법은 나오지 않고, Claude 데스크톱 앱이 받아 둔 Claude Code만 있으면 로그인 단계에서 안내하는 `claude auth login`이 터미널에서 실행되지 않습니다.

## What Changes

- Windows에서 터미널용 Claude Code가 없으면 Claude 데스크톱 앱이 받아 둔 Claude Code를 찾아 설치됨으로 냅니다. 터미널용이 있으면 그것을 먼저 쓰고, 데스크톱 앱이 받아 둔 버전이 여럿이면 가장 높은 버전을 씁니다.
- 감지 결과에서 데스크톱 앱이 받아 둔 Claude Code를 터미널용과 구분할 수 있게 합니다.
- 감지가 끝났는데 설치된 에이전트가 하나도 없으면, 감지 단계에 Claude Code와 Codex의 설치 명령과 복사 버튼을 보여 줍니다. 설치한 뒤 다시 감지를 누르라는 안내도 함께 보여 줍니다.
- 데스크톱 앱이 받아 둔 Claude Code가 로그인 안 됨이면, 로그인 단계에서 터미널용 Claude Code 설치 명령을 로그인 명령보다 먼저 안내합니다.
- 앱은 설치 명령을 보여 주기만 하고 실행하지 않습니다. 로그인 명령을 다루는 방식(FR-START-009)과 같습니다.

감지 단계의 다음 버튼 조건(FR-START-005)은 바꾸지 않습니다. macOS에서 데스크톱 앱이 받아 둔 Claude Code를 찾는 일은 이 변경에서 다루지 않습니다.

## Capabilities

### New Capabilities

없습니다.

### Modified Capabilities

- `agent`: FR-AGENT-001(데스크톱 앱이 받아 둔 Claude Code도 감지), FR-AGENT-003(설치된 항목에서 데스크톱 앱이 받아 둔 것을 구분)
- `start`: FR-START-009(데스크톱 앱이 받아 둔 Claude Code의 로그인 안내), 설치된 에이전트가 없을 때의 설치 안내(새 요구사항)

## Impact

- `src-tauri`: `agent/domain/`의 감지 결과 타입과 조립, `platform/native.rs`, `platform/windows.rs`. 감지 결과 타입이 바뀌므로 `types/bindings/`도 다시 만듭니다.
- `src/renderer`: `features/onboarding/`의 감지 단계와 로그인 단계, `domain/`의 안내 계산
- 새로 추가하는 의존성은 없습니다.
- 데스크톱 앱이 받아 둔 Claude Code를 찾는 코드와 테스트는 이 변경보다 먼저 `feature/windows-claude-hook`에서 작성했습니다. 감지 결과에서 구분하는 부분과 화면 안내는 아직 없습니다. implement 단계에서 delta와 plan에 맞춰 쓴 테스트로 먼저 작성한 코드도 확인합니다.
- 진행 중인 `menu-bar-setup-popup`도 `start`와 시작 설정 화면을 바꿉니다. 바꾸는 요구사항은 겹치지 않지만, 새 요구사항 ID와 같은 컴포넌트를 고치는 부분은 겹칠 수 있습니다.
