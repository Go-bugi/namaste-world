# Verify

| 명령                     | 결과                                   |
| ------------------------ | -------------------------------------- |
| `pnpm format:check:rust` | 통과                                   |
| `pnpm lint:rust`         | 통과                                   |
| `pnpm test:rust`         | 통과(573개)                            |
| `pnpm format:check`      | 통과(다른 작업 폴더 제외. 아래 참고)   |
| `pnpm lint`              | 통과(다른 작업 폴더 제외. 아래 참고)   |
| `pnpm test`              | 통과(361개. 첫 실행은 실패. 아래 참고) |
| `pnpm build`             | 통과                                   |

`pnpm sdd:check`도 통과했습니다(64개. 아이콘 테스트 40개 포함).

- **`pnpm format:check`, `pnpm lint`**: 검사한 PC에서 그대로 돌리면 실패합니다. 문제가 나온 파일은 모두 git에서 제외된 `.claude/worktrees/`의 다른 작업 폴더에 있습니다. CI에는 이 폴더가 없으므로 빼고 다시 돌렸고 둘 다 통과했습니다.
- **`pnpm test`**: 네 번 돌려 첫 번째만 1개가 실패하고 나머지 세 번은 모두 통과했습니다. 실패한 것은 `src/renderer/src/scene/domain/wander.test.ts`의 속성 테스트입니다. 무작위 입력이 전제 조건에 너무 많이 걸려(`too many pre-condition failures`, seed 1065668914) 난 오류이고, 이 변경은 renderer 코드를 건드리지 않습니다. CI에서도 가끔 실패할 수 있습니다.

## 요구사항 연결

모두 연결됨

FR-ICON-003과 FR-ICON-005는 OS 화면에 보이는 모습이라 자동 테스트가 없고 작업에만 나옵니다.

## 직접 확인한 것

- 흰 바탕과 검은 바탕에서 아이콘을 보고 얼굴이 구분되고 이마에 이음매가 없는 것을 확인(FR-ICON-001, FR-ICON-002)
- Windows 실행 파일과 설치 파일에서 16, 32, 48, 256픽셀 아이콘을 꺼내 캐릭터 얼굴인 것을 확인(FR-ICON-004, SC-ICON-001)
- 설치 스크립트(`installer.nsi`)에 제거 프로그램 아이콘과 설치 화면 그림이 지정된 것을 확인(FR-ICON-006, FR-ICON-008)

## 확인하지 못한 것

작업 3.4와 3.5는 사람의 지시로 화면을 보지 않고 완료로 처리했습니다. 아래는 실제로 본 적이 없습니다.

- Windows 설치 창과 제거 창, 시작 메뉴, 바로 가기, 작업 표시줄, 알림 영역의 아이콘(FR-ICON-003, FR-ICON-004, FR-ICON-006, FR-ICON-008)
- macOS 빌드와 dmg 창, 볼륨, Finder, Dock, 메뉴 막대의 아이콘(FR-ICON-003, FR-ICON-004, FR-ICON-005)

결과: 통과
plan-hash: 347986a6808d4dbc
