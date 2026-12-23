# Proposal

## Why

Codex를 데스크톱 앱으로만 설치한 사용자에게는 Codex가 "설치되지 않음"으로 나옵니다. 데스크톱 앱 안에 실행할 수 있는 Codex CLI가 들어 있지만 `PATH`에 등록되지 않아 앱이 찾지 못합니다. Claude Code는 Windows에서 데스크톱 앱이 받아 둔 것까지 감지하지만(FR-AGENT-001) macOS에서는 감지하지 않습니다. 두 에이전트를 Windows와 macOS에서 같은 방식으로 감지하게 합니다.

## What Changes

- Windows와 macOS에서 터미널용 Codex가 없으면 Codex 데스크톱 앱에 든 Codex를 찾아 설치됨으로 냅니다.
- macOS에서 터미널용 Claude Code가 없으면 Claude 데스크톱 앱이 받아 둔 Claude Code를 찾아 설치됨으로 냅니다.
- 규칙은 지금 Windows의 Claude Code와 같습니다. 터미널용이 있으면 그것을 쓰고, 데스크톱 앱에 든 것이면 감지 결과에 그 사실을 담습니다.
- 데스크톱 앱에 든 에이전트가 로그인 안 됨이면, 로그인 단계에서 그 에이전트의 설치 명령을 로그인 명령보다 먼저 안내합니다. 설치 명령은 앱이 도는 OS에 맞춥니다.
- 데스크톱 앱이 업데이트되어 설치 폴더가 바뀌어도 다시 감지하면 새 위치를 찾습니다.

WSL 배포판의 감지, 감지 결과 목록의 모양, 설치된 에이전트가 없을 때의 설치 안내(FR-START-014)는 바꾸지 않습니다.

## Capabilities

### New Capabilities

없습니다.

### Modified Capabilities

- `agent`: 데스크톱 앱에 든 에이전트 감지(새 요구사항), FR-AGENT-001(데스크톱 앱에 든 것을 찾는 OS와 에이전트), FR-AGENT-003(데스크톱 앱에 든 Codex도 구분)
- `start`: FR-START-009(데스크톱 앱에 든 Codex와 macOS의 로그인 안내)

## Impact

- `src-tauri`: `platform/native.rs`, `platform/windows.rs`, `platform/macos.rs`와 `agent/domain/`. 감지 결과 타입의 모양은 바뀌지 않습니다.
- `src/renderer`: `features/onboarding/domain/login.ts`의 로그인 안내 계산
- 다른 기능: 훅 설치, 로그인 확인, 모델 목록 조회는 감지된 항목을 대상으로 하므로 데스크톱 앱만 있는 환경에서도 동작하기 시작합니다. 특히 사용자의 Codex 설정 폴더(`~/.codex`)에 앱의 훅이 새로 설치됩니다.
- 의존성: Windows에 설치된 Store 앱을 조회하는 방법에 따라 Windows 전용 크레이트의 기능이 더 필요할 수 있습니다. plan에서 정합니다.
- 확인한 것: Codex 데스크톱 앱 26.1218.5643.0이 설치된 Windows 11 PC 한 대에서, 앱에 든 `codex.exe`를 앱 밖에서 실행해 버전과 로그인 상태를 읽었습니다.
- 확인하지 않은 것:
  - macOS에서 두 데스크톱 앱에 든 실행 파일의 위치와 실행 여부. 사용자 신고와 다른 도구의 코드에서 본 위치만 알고 있어 Mac에서 확인해야 합니다.
  - Codex 데스크톱 앱에서 한 작업이 앱의 훅을 실행하는지. 실행하지 않으면 감지되어도 캐릭터가 반응하지 않습니다.
