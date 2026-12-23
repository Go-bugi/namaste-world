# Proposal

## Why

앱 아이콘이 아직 프로젝트 템플릿의 기본 그림(원자 모양)이라, 설치할 때나 실행할 때 Namaste World로 알아보기 어렵습니다. macOS 메뉴 막대에는 이미 캐릭터 얼굴을 쓰고 있으므로, 앱 아이콘도 같은 얼굴로 맞춥니다.

## What Changes

- 앱 아이콘을 메뉴 막대 아이콘(`src-tauri/icons/tray.svg`)과 같은 캐릭터 얼굴로 바꿉니다. 곱슬머리, 눈, 콧수염, 귀, 얼굴 윤곽의 모양과 배치는 그대로 두고, 단색 대신 앱에 어울리는 색과 배경을 입힙니다.
- 실행할 때 보이는 아이콘이 바뀝니다. macOS는 Dock과 Finder, Windows는 작업 표시줄, 시작 메뉴, 바탕 화면 바로 가기입니다.
- 설치할 때 보이는 아이콘이 바뀝니다. macOS는 dmg 안의 앱과 dmg 볼륨, Windows는 설치 파일(`setup.exe`)과 설치 화면입니다. Windows 설치 파일에는 지금 아이콘이 따로 지정되어 있지 않아 새로 지정합니다.
- Windows 알림 영역 아이콘은 앱 아이콘을 그대로 쓰므로 함께 바뀝니다.
- macOS 메뉴 막대 아이콘은 바꾸지 않습니다. 메뉴 막대 밝기에 맞춰 macOS가 칠하는 단색 이미지로 남습니다.

## Capabilities

### New Capabilities

- `icon`: 앱을 설치하고 실행할 때 OS에 보이는 앱 아이콘의 모양과 보이는 곳

### Modified Capabilities

## Impact

- `src-tauri/icons/`: 색을 입힌 원본 이미지를 추가하고, 거기서 크기별 PNG와 `icon.icns`, `icon.ico`를 다시 만듭니다. `tray.svg`와 `tray.png`는 그대로 둡니다.
- `src-tauri/tauri.conf.json`: `bundle.windows.nsis`에 설치 파일 아이콘을 지정합니다.
- Rust와 renderer 코드, 의존성은 바뀌지 않습니다.
- 진행 중인 변경 `menu-bar-setup-popup`의 `tray`는 알림 영역 아이콘을 누를 때의 동작을 다룹니다. 이 변경은 그 동작을 바꾸지 않고 Windows에서 보이는 그림만 바꿉니다.
- macOS 화면은 Windows 개발 환경에서 확인할 수 없어, macOS에서 빌드해 따로 확인해야 합니다.
