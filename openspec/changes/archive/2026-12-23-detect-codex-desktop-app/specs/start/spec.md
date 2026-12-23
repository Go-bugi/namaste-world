# Spec Delta

## MODIFIED Requirements

### Requirement: FR-START-009 로그인 안내

로그인 확인 결과가 로그인 안 됨이면, 로그인 확인 단계는 사용자가 터미널에서 직접 실행할 로그인 명령과 그 명령을 클립보드에 복사하는 버튼을 보여 주어야 한다(SHALL). 명령은 Claude Code는 `claude auth login`, Codex는 `codex login`이다. WSL 항목이면 그 배포판의 터미널에서 실행하라는 안내와 배포판 이름을 함께 보여 준다. 데스크톱 앱에 든 에이전트(FR-AGENT-003)면 터미널에 그 명령이 없으므로, 앱이 도는 OS에 맞는 그 에이전트의 설치 명령(FR-START-014)과 복사 버튼을 로그인 명령보다 먼저 보여 주고 설치한 뒤 새 터미널에서 로그인하라고 안내한다. 그래도 로그인 안 됨이면 감지 단계로 돌아가 다시 감지를 누르라는 문구도 함께 보여 준다. 앱은 설치 명령과 로그인 명령을 실행하지 않는다.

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

#### Scenario: 데스크톱 앱에 든 Codex 로그인 안 됨

- **WHEN** 데스크톱 앱에 든 Windows의 Codex가 로그인 안 됨으로 확인됨
- **THEN** Windows용 Codex 설치 명령, 새 터미널에서 실행할 `codex login` 순서로 안내가 보이고, 명령마다 복사 버튼이 있다. 그래도 로그인 안 됨이면 감지 단계로 돌아가 다시 감지를 누르라는 문구도 보인다

#### Scenario: macOS의 데스크톱 앱에 든 Claude Code 로그인 안 됨

- **WHEN** 데스크톱 앱이 받아 둔 macOS의 Claude Code가 로그인 안 됨으로 확인됨
- **THEN** macOS용 Claude Code 설치 명령, 새 터미널에서 실행할 `claude auth login` 순서로 안내가 보이고, Windows용 설치 명령은 보이지 않는다
