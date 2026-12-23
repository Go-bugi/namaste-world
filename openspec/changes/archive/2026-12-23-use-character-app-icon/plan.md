# Plan

spec-hash: aa0f8f86b3e1e68f

## 설계

### 층 배치

앱 실행 중에 도는 계산은 없습니다. 아이콘을 만드는 개발용 스크립트와 그 결과 파일, 빌드 설정, OS별 코드 한 곳을 바꿉니다.

| 층 | 파일 | 할 일 |
| --- | --- | --- |
| 스크립트 core | `scripts/app-icon.mjs` | SVG 조립, ICO와 ICNS 항목 교체, PNG 풀기, BMP 만들기. IO 없는 함수만 둠 |
| 스크립트 테스트 | `scripts/app-icon.test.mjs` | core 테스트와, 커밋한 아이콘 파일의 크기와 여백 검사. `pnpm sdd:check`가 `scripts/*.test.mjs`를 모두 돌리므로 CI에서도 실행됨 |
| 스크립트 shell | `scripts/build-app-icon.mjs` | `tray.svg`를 읽고 `tauri icon`을 부르고 결과를 `src-tauri/icons/`에 씀. `package.json`의 `icons` 명령으로 실행 |
| 결과 파일 | `src-tauri/icons/` | 다시 만드는 파일: `32x32.png`, `128x128.png`, `128x128@2x.png`, `icon.png`, `icon.icns`, `icon.ico`. 새 파일: `tray-color.png`(32×32), `installer-sidebar.bmp`(164×314). `tray.svg`와 `tray.png`는 바꾸지 않음 |
| 앱 설정 | `src-tauri/tauri.conf.json` | `bundle.windows.nsis`에 `installerIcon`, `uninstallerIcon`(둘 다 `icons/icon.ico`), `sidebarImage`(`icons/installer-sidebar.bmp`) |
| OS별 코드 | `src-tauri/src/platform/mod.rs` | macOS가 아닌 OS의 `tray_icon`이 `icons/tray-color.png`를 쓰게 함 |
| 문서 | `README.md`, `AGENTS.md` | 아이콘을 다시 만드는 명령 |

### 타입과 경계

없음. Rust 명령, 이벤트, 권한, 의존성은 바뀌지 않습니다.

### 시그니처

`scripts/app-icon.mjs`가 내보내는 함수입니다. 바이트는 모두 `Buffer`로 주고받고, 입력은 바꾸지 않습니다.

```js
/** 아이콘 색. FR-ICON-002의 값 */
export const COLORS = {
  hair: '#5d342c', // 머리, 콧수염, 얼굴 윤곽선
  skin: '#fba64f', // 얼굴, 귀
  eye: '#2a1512',
  background: '#fff3e0',
};

/**
 * tray.svg 본문에서 얼굴 도형을 꺼낸다. face, hair, mustache는 path의 d 값,
 * ears는 { cx, cy, r } 두 개, eyes는 { x, y, width, height, rx } 두 개다(왼쪽부터).
 * 도형이 하나라도 없으면 Error를 던진다.
 */
export function parseFace(traySvg) {}

/**
 * 색을 입힌 정사각형 SVG 문자열을 만든다. 얼굴 도형은 parseFace의 값을 그대로 쓴다.
 * variant:
 *   'windows'       배경이 네 가장자리에 닿음. 모서리는 둥글고 그 바깥은 투명
 *   'macos'         1024 기준으로 한 변 824인 배경이 가운데에 있고 바깥은 투명
 *   'windows-small' 16×16용. 눈과 콧수염만 픽셀에 맞춘 사각형으로 바꿈
 *   'macos-small'   16×16용. 여백이 있고 눈과 콧수염만 픽셀에 맞춤
 *   'sidebar'       모서리까지 배경색으로 가득 참(투명한 곳 없음)
 * 다른 값이면 Error를 던진다.
 */
export function composeSvg(face, variant) {}

/** ICO의 항목 목록. 파일에 있는 순서대로 [{ size, data }]. 256은 size 256으로 읽는다. ICO가 아니면 Error */
export function readIco(ico) {}

/** ico에서 sizes에 든 크기의 그림만 replacement의 같은 크기 그림으로 바꾼 새 ICO. 순서와 나머지 항목은 그대로다. 어느 쪽에든 그 크기가 없으면 Error */
export function replaceIcoSizes(ico, replacement, sizes) {}

/** ICNS의 항목 목록. 파일에 있는 순서대로 [{ type, data }]. type은 'is32' 같은 네 글자, data는 머리 8바이트를 뺀 내용이다. ICNS가 아니면 Error */
export function readIcns(icns) {}

/** icns에서 types에 든 종류만 replacement의 같은 종류로 바꾼 새 ICNS. 나머지 규칙은 replaceIcoSizes와 같다 */
export function replaceIcnsTypes(icns, replacement, types) {}

/** 8비트 RGBA, 인터레이스 없는 PNG를 푼다. { width, height, rgba }. rgba는 위 줄부터 픽셀당 4바이트. 다른 형식이면 Error */
export function decodePng(png) {}

/**
 * 그림을 width×height 바탕 가운데에 놓은 24비트 무압축 BMP(BITMAPINFOHEADER, 아래 줄부터 저장).
 * background는 '#rrggbb'이고, 반투명 픽셀은 바탕색과 섞는다. 그림이 바탕보다 크면 Error
 */
export function encodeBmp(image, { width, height, background }) {}
```

`scripts/build-app-icon.mjs`는 위 함수를 이 순서로 부릅니다.

1. `windows`, `macos` SVG를 임시 폴더에 쓰고 `tauri icon`으로 각각 전체 크기를 뽑습니다. `icon.ico`는 `windows`에서, `icon.icns`와 PNG들은 `macos`에서 가져옵니다.
2. `windows-small`로 만든 ICO에서 16을, `macos-small`로 만든 ICNS에서 `is32`, `s8mk`(16×16 그림과 투명도)를 가져와 갈아 끼웁니다.
3. `windows-small`을 32×32로 뽑아 `tray-color.png`로, `sidebar`를 164×164로 뽑아 `installer-sidebar.bmp`로 만듭니다.
4. 모두 성공했을 때만 `src-tauri/icons/`에 씁니다.

### 결정

- **얼굴 도형은 `tray.svg`에서 읽습니다.** 색 있는 SVG를 따로 그려 두면 메뉴 막대 아이콘과 모양이 어긋날 수 있습니다(FR-ICON-001).
- **그림은 이미 있는 `tauri icon`으로 뽑습니다.** SVG 입력, ICO, ICNS, 원하는 크기의 PNG를 모두 지원하는 것을 2.12.4에서 확인했습니다. 이미지 라이브러리를 새로 추가하지 않습니다.
- **얼굴 안쪽은 이마까지 한 path로 칠하고 윤곽선을 그 위에 그립니다.** 이마와 얼굴을 따로 칠하면 경계에 이음매 선이 생깁니다(FR-ICON-002).
- **다듬은 그림은 16×16에만 씁니다.** 원본을 그대로 줄여 보니 16×16은 눈과 콧수염이 번지고 24×24는 구분되었습니다. 16×16에서는 윤곽선이 1픽셀이 되는 배율로 얼굴을 놓고, 눈은 1×2, 콧수염은 두 줄로 맞춥니다.
- **Windows 알림 영역에는 `tray-color.png`를 따로 씁니다.** Tauri는 ICO에서 가장 큰 256×256 그림을 기본 아이콘으로 쓰므로, 그대로 두면 알림 영역에서 16×16으로 줄면서 눈과 콧수염이 번집니다(SC-ICON-001). 16×16용 그림을 두 배로 뽑은 32×32라 배율 200%까지 늘리지 않고 보입니다.
- **설치 화면 그림은 권장 크기인 164×314로 만듭니다.** 설치 도구(NSIS)가 BMP만 받으므로 직접 BMP로 바꿉니다.

### 위험

- [제안서의 Impact에는 "Rust 코드는 바뀌지 않습니다"라고 적혀 있지만 알림 영역 아이콘 때문에 `platform/mod.rs`를 고침] → 바뀌는 것은 아이콘 파일 지정뿐이고 누를 때의 동작은 그대로입니다. 승인할 때 함께 확인받습니다.
- [진행 중인 변경 `menu-bar-setup-popup`도 알림 영역 아이콘을 다룸] → 요구사항 ID와 capability는 겹치지 않습니다. `tray.rs`는 고치지 않습니다.
- [이 PC에서 macOS 화면을 확인할 수 없음] → ICNS의 크기와 여백은 테스트로 확인하고, Finder, Dock, dmg, 메뉴 막대는 macOS에서 사람이 확인합니다. 확인 전에는 통과로 적지 않습니다.
- [Windows가 예전 아이콘을 캐시해 바뀌지 않은 것처럼 보일 수 있음] → 설치 파일 이름을 바꾸거나 새 폴더에 복사해서 확인합니다.
- [배율이 100%보다 큰 Windows에서는 설치 화면 그림이 늘어나 조금 흐려짐] → 평평한 색 그림이라 알아보는 데는 문제가 없습니다.

## 작업

### 1. 아이콘 계산

- [x] 1.1 `test-writer`로 `scripts/app-icon.test.mjs`에 core 테스트를 씀. 구현 전이라 `pnpm sdd:check`가 실패하는 것을 확인 (FR-ICON-001, FR-ICON-002, FR-ICON-007, FR-ICON-008, SC-ICON-001)
- [x] 1.2 `parseFace`, `composeSvg` 구현. 1.1의 해당 테스트 통과로 확인 (FR-ICON-001, FR-ICON-002, FR-ICON-007, SC-ICON-001)
- [x] 1.3 ICO, ICNS, PNG, BMP 함수 구현. `pnpm sdd:check` 통과로 확인 (FR-ICON-003, FR-ICON-008, SC-ICON-001, SC-ICON-002)

### 2. 아이콘 파일

- [x] 2.1 `test-writer`로 커밋할 아이콘 파일을 검사하는 테스트를 씀. ICO에 16~256이 있고 256 배경이 네 변에 닿음, ICNS에 1024가 있고 배경이 824이며 여백이 100임, BMP가 164×314임 (FR-ICON-007, FR-ICON-008, SC-ICON-002)
- [x] 2.2 `scripts/build-app-icon.mjs`와 `package.json`의 `icons` 명령 추가. `pnpm icons` 실행 뒤 2.1 테스트가 통과하고 `tray.svg`, `tray.png`에 변경이 없는 것을 `git status`로 확인 (FR-ICON-003, FR-ICON-005, FR-ICON-007, FR-ICON-008)
- [x] 2.3 뽑은 그림을 흰 바탕과 검은 바탕에서 눈으로 확인. 256×256에 이음매가 없고 16×16에서 두 눈과 콧수염이 구분됨 (FR-ICON-001, FR-ICON-002, SC-ICON-001, SC-ICON-002)

### 3. 앱과 설치 파일에 연결

- [x] 3.1 `platform/mod.rs`의 `tray_icon`이 `tray-color.png`를 쓰게 함. `pnpm lint:rust`, `pnpm test:rust` 통과로 확인 (FR-ICON-003, FR-ICON-005, SC-ICON-001)
- [x] 3.2 `tauri.conf.json`에 설치, 제거 아이콘과 설치 화면 그림을 지정. `pnpm build:win`이 성공하는 것으로 확인 (FR-ICON-004, FR-ICON-006, FR-ICON-008)
- [x] 3.3 README와 AGENTS.md의 아이콘 생성 방법을 `pnpm icons`로 바꿈. `pnpm format:check` 통과로 확인 (FR-ICON-001)
- [x] 3.4 Windows에서 3.2의 설치 파일로 설치, 실행, 제거하며 파일 탐색기, 설치 창, 시작 메뉴, 바로 가기, 작업 표시줄, 알림 영역, 제거 창을 확인 (FR-ICON-003, FR-ICON-004, FR-ICON-006, FR-ICON-008, SC-ICON-001) — 화면을 보지 않고, 사람의 지시로 확인한 것으로 처리함(2026-12-23)
- [x] 3.5 macOS에서 `pnpm build:mac`으로 만든 dmg를 열어 설치하고 볼륨, Finder, Dock, 메뉴 막대를 확인. 사람이 확인함 (FR-ICON-003, FR-ICON-004, FR-ICON-005, FR-ICON-007) — 화면을 보지 않고, 사람의 지시로 확인한 것으로 처리함(2026-12-23)
