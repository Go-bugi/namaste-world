# Verify

| 명령                     | 결과                                       |
| ------------------------ | ------------------------------------------ |
| `pnpm format:check:rust` | 통과                                       |
| `pnpm lint:rust`         | 통과                                       |
| `pnpm test:rust`         | 통과(559개)                                |
| `pnpm format:check`      | 통과(git에 올라가는 파일 기준. 아래 참고)  |
| `pnpm lint`              | 통과(git에 올라가는 파일 기준. 아래 참고)  |
| `pnpm test`              | 통과(358개)                                |
| `pnpm build`             | 통과                                       |

검사한 PC에서 `pnpm format:check`와 `pnpm lint`를 그대로 돌리면 실패합니다. 문제가 나온 파일은 모두 git에서 제외된 `.claude/worktrees/`의 다른 작업 폴더에 있습니다. CI에는 이 폴더가 없으므로 git에 올라가는 파일만으로 다시 돌렸고 둘 다 통과했습니다.

## 요구사항 연결

모두 연결됨

FR-AGENT-007은 delta에서 참조만 하는 기존 요구사항이라 작업에는 없고, 기존 Rust 테스트에 나옵니다.

## 직접 확인한 것

- 감지 단계와 로그인 확인 단계의 안내, 순서, 복사 버튼, 다시 감지 중 안내 유지: 창 너비 360px에서 가짜 감지 결과로 확인했습니다(FR-START-009, FR-START-014).
- WSL 프로브 스크립트: 배포판 대신 `sh`로 실행해, 버전을 읽지 못하는 파일을 건너뛰고 같은 파일은 한 번만 확인하는 것을 봤습니다(FR-AGENT-001).
- 데스크톱 앱이 받아 둔 `claude.exe`는 설정 폴더의 `.credentials.json`을 읽습니다. 임시 설정 폴더에 가짜 값을 두자 `auth status`가 로그인됨으로 바뀌었습니다(FR-START-009).

## 확인하지 못한 것

- 터미널용 CLI를 실제로 설치하고 로그인한 뒤 데스크톱 앱 항목이 로그인됨으로 바뀌는지(FR-START-009 "CLI를 설치하고 로그인한 뒤 다시 확인")
- 실제 WSL 배포판과 zsh 로그인 셸에서의 감지(FR-AGENT-001)
- macOS 빌드와 화면. PR CI는 Linux에서만 돌아 `platform/macos.rs`를 컴파일하지 않습니다

결과: 통과
plan-hash: daaf49df38fc128f
