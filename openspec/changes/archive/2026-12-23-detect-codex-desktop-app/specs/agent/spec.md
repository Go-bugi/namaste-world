# Spec Delta

## ADDED Requirements

### Requirement: FR-AGENT-019 데스크톱 앱에 든 에이전트 감지

앱은 Windows 자체와 macOS에서 터미널용을 찾지 못한 에이전트마다, Claude 데스크톱 앱이 받아 둔 Claude Code와 Codex 데스크톱 앱에 들어 있는 Codex를 찾아 그 환경의 항목으로 감지해야 한다(SHALL). Windows의 Codex 데스크톱 앱은 Microsoft Store로 설치한 앱이고, macOS의 Codex 데스크톱 앱은 `/Applications`나 사용자 홈의 `Applications`에 있는 앱이다. 데스크톱 앱이 없거나, 있는지 확인하지 못했거나, 그 안에 실행 파일이 없으면 설치되지 않음으로 낸다. WSL 배포판의 결과에는 영향을 주지 않는다.

#### Scenario: Windows에 Codex 데스크톱 앱만 있음

- **WHEN** Windows에 Codex 데스크톱 앱이 있고 터미널용 `codex`는 없음
- **THEN** Windows 환경의 Codex가 데스크톱 앱에 든 실행 파일의 경로와 버전으로 설치됨으로 나온다

#### Scenario: macOS에 Codex 데스크톱 앱만 있음

- **WHEN** macOS의 `/Applications`에 Codex 데스크톱 앱이 있고 터미널용 `codex`는 없음
- **THEN** macOS 환경의 Codex가 데스크톱 앱에 든 실행 파일의 경로와 버전으로 설치됨으로 나온다

#### Scenario: macOS에 데스크톱 앱이 받아 둔 Claude Code만 있음

- **WHEN** macOS에 터미널용 `claude`는 없고 Claude 데스크톱 앱이 받아 둔 Claude Code만 있음
- **THEN** macOS 환경의 Claude Code가 데스크톱 앱이 받아 둔 실행 파일의 경로와 버전으로 설치됨으로 나온다

#### Scenario: 터미널용 Codex도 있음

- **WHEN** Windows에 Codex 데스크톱 앱이 있고 npm 전역 설치로 `codex`도 설치되어 있음
- **THEN** Windows 환경의 Codex 항목은 하나만 나오고, 경로와 버전은 npm으로 설치한 `codex`의 것이다

#### Scenario: 터미널용 Codex의 버전 확인 실패

- **WHEN** Windows에 Codex 데스크톱 앱이 있고, 터미널용 `codex`는 버전을 읽을 수 없음
- **THEN** Codex는 데스크톱 앱의 것으로 바뀌지 않고 확인 실패로 나오며, 이유는 버전 확인 실패다

#### Scenario: 데스크톱 앱에 든 실행 파일의 버전 확인 실패

- **WHEN** 터미널용 `codex`는 없고, 데스크톱 앱에 든 `codex`는 버전 확인 명령이 실패함
- **THEN** Codex는 확인 실패로 나오고, 이유는 버전 확인 실패다

#### Scenario: 데스크톱 앱 업데이트

- **WHEN** Windows에서 데스크톱 앱에 든 Codex가 감지된 뒤 데스크톱 앱이 업데이트되어 설치 폴더가 바뀌었고, 사용자가 다시 감지를 요청함
- **THEN** Codex가 업데이트된 데스크톱 앱의 경로와 버전으로 설치됨으로 나온다

#### Scenario: 데스크톱 앱을 확인하지 못함

- **WHEN** Windows에 터미널용 `codex`가 없고, Codex 데스크톱 앱이 설치되어 있는지 확인하는 일이 오류로 끝남
- **THEN** Codex는 설치되지 않음으로 나오고, Claude Code의 결과는 그대로 나온다

#### Scenario: WSL에는 영향 없음

- **WHEN** Windows에 Codex 데스크톱 앱이 있고 실행 중인 WSL 배포판 `Ubuntu` 안에는 `codex`가 없음
- **THEN** Codex는 Windows 환경에서 설치됨, WSL `Ubuntu` 환경에서 설치되지 않음으로 나온다

## MODIFIED Requirements

### Requirement: FR-AGENT-001 지원 에이전트 감지

앱은 Claude Code(`claude`)와 Codex CLI(`codex`)가 설치되어 있는지 감지해야 한다(SHALL). 감지 시점과 결과를 주는 방식은 FR-AGENT-007을 따른다. 한 환경에 같은 에이전트의 실행 파일이 여럿이면 찾은 순서대로 버전을 읽을 수 있는 첫 번째를 쓴다. Windows 자체와 macOS에서는 터미널용을 찾지 못한 에이전트만 데스크톱 앱에 든 것을 찾고(FR-AGENT-019), 데스크톱 앱이 받아 둔 Claude Code가 여럿이면 가장 높은 버전을 쓴다. 두 에이전트 외의 프로그램은 감지 대상이 아니다.

#### Scenario: 둘 다 설치됨

- **WHEN** macOS에 `claude`와 `codex`가 모두 설치되어 있고 감지가 끝남
- **THEN** 결과에 Claude Code와 Codex가 각각 설치됨으로 나온다

#### Scenario: 하나만 설치됨

- **WHEN** `claude`만 설치되어 있고 `codex`는 어느 환경에도 없음
- **THEN** 결과에 Claude Code는 설치됨, Codex는 설치되지 않음으로 나온다

#### Scenario: 설치 방법과 무관

- **WHEN** 에이전트가 공식 설치 스크립트, npm 전역 설치, Homebrew, winget 가운데 어느 방법으로 설치되어 있음
- **THEN** 설치 방법과 상관없이 설치됨으로 나온다

#### Scenario: 앱을 켠 채 안내대로 설치

- **WHEN** 앱이 켜져 있는 동안 사용자가 FR-START-014의 설치 명령으로 Claude Code나 Codex를 설치하고 다시 감지를 누름
- **THEN** 앱을 다시 켜지 않아도 설치한 에이전트가 설치됨으로 나온다

#### Scenario: 버전을 읽지 못하는 실행 파일이 앞에 남아 있음

- **WHEN** `PATH` 앞쪽 폴더의 `claude`는 버전을 읽을 수 없고, 뒤쪽 폴더에 새로 설치한 `claude`는 버전을 읽을 수 있음
- **THEN** Claude Code는 새로 설치한 실행 파일의 경로와 버전으로 설치됨으로 나온다

#### Scenario: 터미널용의 버전을 읽지 못하고 데스크톱 앱이 받아 둔 것이 있음

- **WHEN** Windows에 버전을 읽을 수 없는 터미널용 Claude Code만 있고, 데스크톱 앱이 받아 둔 Claude Code도 있음
- **THEN** Claude Code는 확인 실패로 나오고 이유는 버전 확인 실패다

#### Scenario: 데스크톱 앱이 받아 둔 Claude Code만 있음

- **WHEN** Windows에 터미널용 Claude Code는 없고 Claude 데스크톱 앱이 받아 둔 Claude Code만 있음
- **THEN** Windows 환경의 Claude Code가 설치됨으로 나온다

#### Scenario: 터미널용과 데스크톱 앱이 받아 둔 것이 모두 있음

- **WHEN** Windows에 터미널용 Claude Code 2.1.300과 데스크톱 앱이 받아 둔 Claude Code 2.1.355가 있음
- **THEN** Windows 환경의 Claude Code 항목은 터미널용 2.1.300 하나다

#### Scenario: 데스크톱 앱이 받아 둔 버전이 여럿

- **WHEN** 터미널용 Claude Code는 없고 데스크톱 앱이 받아 둔 Claude Code가 2.1.99와 2.1.355임
- **THEN** Windows 환경의 Claude Code 항목의 버전은 2.1.355다

### Requirement: FR-AGENT-003 설치된 항목의 내용

설치됨으로 나온 항목은 실행 환경, 그 환경에서 에이전트를 실행할 수 있는 실행 파일 경로, 버전 문자열을 담아야 한다(SHALL). WSL 항목의 경로는 그 배포판 안의 경로이고 배포판 이름이 함께 나온다. 데스크톱 앱에 든 에이전트(FR-AGENT-019)면 그 사실도 담는다. 이후 기능은 이 정보만으로 같은 에이전트를 실행할 수 있어야 한다.

#### Scenario: WSL 항목

- **WHEN** WSL 배포판 `Ubuntu`의 `/home/user/.local/bin/claude`에 Claude Code가 있음
- **THEN** 항목에 실행 환경 WSL, 배포판 이름 `Ubuntu`, 경로 `/home/user/.local/bin/claude`, 그 실행 파일이 알려 준 버전이 담긴다

#### Scenario: 버전을 읽지 못함

- **WHEN** 실행 파일은 찾았지만 찾은 실행 파일 모두 버전 확인 명령이 실패하거나 시간 안에 응답하지 않음
- **THEN** 항목은 설치됨이 아니라 확인 실패로 나오고, 이유는 버전 확인 실패다

#### Scenario: 데스크톱 앱이 받아 둔 항목

- **WHEN** Windows 환경의 Claude Code가 데스크톱 앱이 받아 둔 실행 파일로 감지됨
- **THEN** 항목에 그 실행 파일의 경로와 버전, 데스크톱 앱이 받아 둔 것이라는 사실이 담긴다

#### Scenario: 터미널용 항목

- **WHEN** Windows 환경의 Claude Code가 터미널용 실행 파일로 감지됨
- **THEN** 항목은 데스크톱 앱이 받아 둔 것으로 나오지 않는다

#### Scenario: 데스크톱 앱에 든 Codex 항목

- **WHEN** Windows 환경의 Codex가 데스크톱 앱에 든 실행 파일로 감지됨
- **THEN** 항목에 그 실행 파일의 경로와 버전, 데스크톱 앱에 든 것이라는 사실이 담긴다
