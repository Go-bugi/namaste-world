# Verify

| 명령                     | 결과          |
| ------------------------ | ------------- |
| `pnpm format:check:rust` | 통과          |
| `pnpm lint:rust`         | 통과          |
| `pnpm test:rust`         | 통과(571개)   |
| `pnpm format:check`      | 통과          |
| `pnpm lint`              | 통과          |
| `pnpm test`              | 통과(361개)   |
| `pnpm build`             | 통과          |

Windows 11 PC에서 돌린 결과입니다.

## 요구사항 연결

모두 연결됨

FR-AGENT-007과 FR-START-014는 delta에서 참조만 하는 기존 요구사항이라 작업에는 없고, 기존 테스트에 나옵니다.

## 직접 확인한 것

- Codex 데스크톱 앱 26.1218.5643.0만 있고 터미널용 `codex`는 없는 Windows PC에서 실제 패키지 조회로 감지했습니다. Codex는 앱에 든 `codex.exe`의 경로, 버전 0.180.0-alpha.5, `desktopApp`으로 설치됨이 나왔고, Claude Code는 터미널용으로 나왔습니다. 감지에 약 0.06초 걸렸습니다(FR-AGENT-001, FR-AGENT-003, FR-AGENT-019, SC-AGENT-001).
- 같은 `codex.exe`로 `login status`를 실행해 로그인 상태를 읽었습니다.
- `macos.rs`의 후보 찾기 함수를 임시 테스트에 옮겨 Windows에서 실행했습니다. 가짜 홈 폴더에서 가장 높은 버전의 Claude Code를 골랐습니다(FR-AGENT-019).

## 확인하지 못한 것

- macOS 컴파일, 테스트, 실제 감지. PR CI도 Linux에서만 돌아 `platform/macos.rs`를 컴파일하지 않습니다. 두 데스크톱 앱에 든 실행 파일의 위치도 실제 Mac에서 보지 못했습니다(FR-AGENT-019).
- Codex 데스크톱 앱에서 한 작업이 앱의 훅을 실행해 캐릭터가 반응하는지. Windows에서 훅이 실행되지 않는다는 사용자 신고가 있습니다.
- 앱 화면에서 본 감지 단계와 로그인 안내. 안내 내용은 테스트로만 확인했습니다(FR-START-009).
- 실제 WSL 배포판에서의 감지. 확인한 PC에 WSL이 없습니다(FR-AGENT-019).

결과: 통과
plan-hash: 69ac8f49f3703f81
