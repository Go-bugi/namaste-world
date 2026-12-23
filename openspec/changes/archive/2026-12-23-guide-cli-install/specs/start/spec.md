# Spec Delta

## ADDED Requirements

### Requirement: FR-START-014 에이전트 설치 안내

감지가 끝났고 설치됨인 항목이 하나도 없으면, 감지 단계는 앱이 도는 OS(Windows 자체나 macOS)에서 설치되지 않음이거나 버전 확인 실패인 에이전트마다 설치 명령과 그 명령을 클립보드에 복사하는 버튼을 보여 주어야 한다(SHALL). 명령은 각 에이전트의 공식 설치 스크립트를 실행하는 명령이고, Windows의 명령은 PowerShell, 명령 프롬프트, Git Bash 어디에서나 실행된다. 터미널에서 실행한 뒤 다시 감지를 누르라는 안내도 보여 준다. 버전 확인 실패인 에이전트에는 최신 버전으로 업데이트하거나 제거한 뒤 다시 설치하라고, 멈춘 WSL 배포판이 있으면 그 안에 이미 설치했을 때는 다시 감지만 누르라고 덧붙인다. 다시 감지하는 동안에는 이전 결과에 따른 안내를 그대로 둔다. WSL 배포판용 설치 명령은 보여 주지 않는다. 설치됨인 항목이 하나라도 있으면 보여 주지 않는다. 앱은 설치 명령을 실행하지 않는다.

#### Scenario: Windows에 아무것도 없음

- **WHEN** Windows에서 감지가 끝났고 Claude Code와 Codex가 모두 설치되지 않음임
- **THEN** 감지 단계에 터미널에서 실행할 Claude Code 설치 명령 `powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"`와 Codex 설치 명령 `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"`가 각각 복사 버튼과 함께 보이고, 설치한 뒤 다시 감지를 누르라는 안내가 보인다

#### Scenario: macOS에 아무것도 없음

- **WHEN** macOS에서 감지가 끝났고 Claude Code와 Codex가 모두 설치되지 않음임
- **THEN** 감지 단계에 터미널에서 실행할 Claude Code 설치 명령 `curl -fsSL https://claude.ai/install.sh | bash`와 Codex 설치 명령 `curl -fsSL https://chatgpt.com/codex/install.sh | sh`가 각각 복사 버튼과 함께 보인다

#### Scenario: 설치 명령 복사

- **WHEN** Codex 설치 명령의 복사 버튼을 누름
- **THEN** 클립보드에 Codex 설치 명령이 복사되고, 복사되었음이 보인다

#### Scenario: 하나라도 설치됨

- **WHEN** 감지 결과에서 Codex는 설치됨이고 Claude Code는 설치되지 않음임
- **THEN** 설치 안내는 보이지 않는다

#### Scenario: WSL에만 설치됨

- **WHEN** Windows 환경에는 두 에이전트가 모두 없고 WSL `Ubuntu`의 Codex가 설치됨임
- **THEN** 설치 안내는 보이지 않는다

#### Scenario: 버전 확인 실패인 에이전트

- **WHEN** 설치됨인 항목이 없고, Windows의 Claude Code는 확인 실패(이유는 버전 확인 실패), Codex는 설치되지 않음임
- **THEN** 두 에이전트의 설치 명령이 모두 보이고, Claude Code에는 "설치된 Claude Code의 버전을 확인할 수 없습니다. 최신 버전으로 업데이트하거나, 제거한 뒤 다시 설치해 주세요."가 함께 보인다

#### Scenario: 시간 초과로 확인 실패인 에이전트

- **WHEN** 설치됨인 항목이 없고, Windows의 두 에이전트가 모두 확인 실패(이유는 시간 초과)임
- **THEN** 설치 명령은 보이지 않는다

#### Scenario: 멈춘 WSL 배포판이 있음

- **WHEN** Windows 환경에는 두 에이전트가 모두 없고 WSL `Ubuntu`의 두 에이전트는 멈춤임
- **THEN** Windows용 설치 명령이 보이고, WSL에 이미 설치했다면 다시 감지만 누르면 된다는 문구가 함께 보인다

#### Scenario: WSL 배포판에도 없음

- **WHEN** Windows 환경과 WSL `Ubuntu`에 두 에이전트가 모두 없음
- **THEN** Windows용 설치 명령만 에이전트마다 하나씩 보이고, WSL `Ubuntu`용 설치 명령은 보이지 않는다

#### Scenario: 다시 감지 중

- **WHEN** 설치 안내가 보이는 상태에서 사용자가 다시 감지를 눌러 감지가 진행 중임
- **THEN** 이전 결과 목록과 설치 안내가 그대로 보인다

#### Scenario: 처음 감지 중

- **WHEN** 앱 시작 감지가 진행 중이고 보관한 결과가 없음
- **THEN** 설치 안내는 보이지 않는다

#### Scenario: 설치한 뒤 다시 감지

- **WHEN** 설치 안내가 보이는 상태에서 사용자가 Claude Code를 설치하고 다시 감지를 눌러 Claude Code가 설치됨으로 나옴
- **THEN** 설치 안내가 사라지고, 다시 감지 뒤의 훅 설치가 끝나면 다음 버튼이 활성화된다

## MODIFIED Requirements

### Requirement: FR-START-009 로그인 안내

로그인 확인 결과가 로그인 안 됨이면, 로그인 확인 단계는 사용자가 터미널에서 직접 실행할 로그인 명령과 그 명령을 클립보드에 복사하는 버튼을 보여 주어야 한다(SHALL). 명령은 Claude Code는 `claude auth login`, Codex는 `codex login`이다. WSL 항목이면 그 배포판의 터미널에서 실행하라는 안내와 배포판 이름을 함께 보여 준다. 데스크톱 앱이 받아 둔 Claude Code(FR-AGENT-003)면 터미널에 `claude` 명령이 없으므로, FR-START-014의 Claude Code 설치 명령과 복사 버튼을 로그인 명령보다 먼저 보여 주고 설치한 뒤 새 터미널에서 로그인하라고 안내한다. 그래도 로그인 안 됨이면 감지 단계로 돌아가 다시 감지를 누르라는 문구도 함께 보여 준다. 앱은 설치 명령과 로그인 명령을 실행하지 않는다.

#### Scenario: Claude Code 로그인 안 됨

- **WHEN** macOS의 Claude Code가 로그인 안 됨으로 확인됨
- **THEN** 터미널에서 `claude auth login`을 실행하라는 안내와 복사 버튼이 보인다

#### Scenario: 명령 복사

- **WHEN** 로그인 안내의 복사 버튼을 누름
- **THEN** 클립보드에 로그인 명령이 복사되고, 복사되었음이 보인다

#### Scenario: WSL Codex 로그인 안 됨

- **WHEN** WSL `Ubuntu`의 Codex가 로그인 안 됨으로 확인됨
- **THEN** WSL `Ubuntu` 터미널에서 `codex login`을 실행하라는 안내와 복사 버튼이 보인다

#### Scenario: 로그인됨이면 안내 없음

- **WHEN** 로그인 상태가 로그인됨으로 확인됨
- **THEN** 로그인 명령 안내와 복사 버튼은 보이지 않는다

#### Scenario: 데스크톱 앱이 받아 둔 Claude Code 로그인 안 됨

- **WHEN** 데스크톱 앱이 받아 둔 Windows의 Claude Code가 로그인 안 됨으로 확인됨
- **THEN** Claude Code 설치 명령, 새 터미널에서 실행할 `claude auth login` 순서로 안내가 보이고, 명령마다 복사 버튼이 있다. 그래도 로그인 안 됨이면 감지 단계로 돌아가 다시 감지를 누르라는 문구도 보인다

#### Scenario: 터미널용 Claude Code 로그인 안 됨

- **WHEN** 터미널용으로 설치된 Windows의 Claude Code가 로그인 안 됨으로 확인됨
- **THEN** `claude auth login` 안내와 복사 버튼만 보이고 설치 명령은 보이지 않는다

#### Scenario: CLI를 설치하고 로그인한 뒤 다시 확인

- **WHEN** 데스크톱 앱이 받아 둔 Claude Code로 감지된 상태에서 사용자가 안내대로 CLI를 설치하고 로그인한 뒤 다시 확인 버튼을 누름
- **THEN** 다시 감지하지 않고 로그인 상태만 새로 확인하며, 결과가 로그인됨으로 바뀐다
