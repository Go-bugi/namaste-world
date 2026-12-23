# Verify

| 명령                     | 결과 |
| ------------------------ | ---- |
| `pnpm format:check:rust` | 통과 |
| `pnpm lint:rust`         | 통과 |
| `pnpm test:rust`         | 통과 |
| `pnpm format:check`      | 통과 |
| `pnpm lint`              | 통과 |
| `pnpm test`              | 통과 |
| `pnpm build`             | 통과 |

## 요구사항 연결

모두 연결됨. FR-AGENT-007, FR-LEVEL-007, FR-START-001, FR-START-002, FR-START-006, FR-START-013, FR-START-014, FR-START-015, FR-TRAY-001~003, FR-WINDOW-001, FR-WINDOW-003, FR-WINDOW-006, FR-WINDOW-007이 plan.md 작업에 나옵니다. FR-START-015, FR-TRAY-001~003, FR-WINDOW-001은 자동 테스트가 없고 작업 5.1에서 macOS로 확인했습니다. 나머지는 테스트 제목이나 Rust 테스트 이름에도 나옵니다.

설정을 마치기 전에 숨긴 창을 불러내는 경우(FR-WINDOW-006)는 독 아이콘 대신 앱을 다시 실행해 확인했습니다. 두 동작은 같은 함수(`window::show_current`)를 부릅니다.

## 미확인

작업 5.2는 Windows에서 확인하지 않고 넘어가기로 사람이 정했습니다. 알림 영역 아이콘과 종료 메뉴, 최소화한 창 복구, Alt+F4 종료, 저장한 설정으로 바로 켜기, 셸 선택 뒤의 감지는 Windows에서 실행해 보지 않았습니다(FR-AGENT-007, FR-START-001, FR-START-013, FR-START-014, FR-TRAY-001~003, FR-WINDOW-007). Windows 전용 코드가 컴파일되는지도 확인하지 않았습니다. PR CI는 Ubuntu에서만 돌고, Windows 빌드는 머지한 뒤 릴리스 워크플로(`release-please.yml`)에서 처음 합니다.

Windows에서 앱을 켠 뒤 셸을 바꾸면 훅을 다시 설치하는 동안 이전 결과가 잠깐 "완료"로 보일 수 있습니다. 코드 리뷰에서 찾았고 고치지 않았습니다.

결과: 통과
plan-hash: 5189fe911a53ad50
