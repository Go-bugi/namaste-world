/**
 * 앱 아이콘과 Windows 설치 화면 그림을 다시 만든다. 얼굴 모양은 `src-tauri/icons/tray.svg`에서 읽는다.
 * macOS 메뉴 막대가 쓰는 `tray.png`는 만들지 않는다. `tray.svg`를 고치면 `tray.png`도 36×36으로 따로 뽑아야 한다.
 *
 * 사용법: pnpm icons
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  COLORS,
  composeSvg,
  decodePng,
  encodeBmp,
  parseFace,
  replaceIcnsTypes,
  replaceIcoSizes,
} from './app-icon.mjs';

const ICONS = fileURLToPath(new URL('../src-tauri/icons/', import.meta.url));
const TAURI = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');

/** 설치 창 시작 화면과 완료 화면 왼쪽 그림의 크기(NSIS 권장 크기) */
const SIDEBAR = { width: 164, height: 314 };
const TRAY_SIZE = 32;

const face = parseFace(readFileSync(join(ICONS, 'tray.svg'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'app-icon-'));

/** variant 그림을 `tauri icon`으로 뽑고, 뽑은 파일을 읽는 함수를 돌려준다. pngSize를 주면 그 크기의 PNG만 뽑는다. */
function render(variant, pngSize) {
  const source = join(work, `${variant}.svg`);
  const output = join(work, pngSize ? `${variant}-${pngSize}` : variant);
  writeFileSync(source, composeSvg(face, variant));
  const size = pngSize ? ['--png', String(pngSize)] : [];
  execFileSync(process.execPath, [TAURI, 'icon', source, '--output', output, ...size], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return (name) => readFileSync(join(output, name));
}

try {
  const windows = render('windows');
  const macos = render('macos');
  const windowsSmall = render('windows-small');
  const macosSmall = render('macos-small');
  const tray = render('windows-small', TRAY_SIZE);
  const sidebar = render('sidebar', SIDEBAR.width);

  const files = {
    '32x32.png': macos('32x32.png'),
    '128x128.png': macos('128x128.png'),
    '128x128@2x.png': macos('128x128@2x.png'),
    'icon.png': macos('icon.png'),
    'icon.ico': replaceIcoSizes(windows('icon.ico'), windowsSmall('icon.ico'), [16]),
    // is32는 16×16 그림, s8mk는 그 투명도다
    'icon.icns': replaceIcnsTypes(macos('icon.icns'), macosSmall('icon.icns'), ['is32', 's8mk']),
    'tray-color.png': tray(`${TRAY_SIZE}x${TRAY_SIZE}.png`),
    'installer-sidebar.bmp': encodeBmp(
      decodePng(sidebar(`${SIDEBAR.width}x${SIDEBAR.width}.png`)),
      { ...SIDEBAR, background: COLORS.background },
    ),
  };
  // 모두 만든 뒤에 쓴다. 중간에 실패하면 지금 아이콘이 그대로 남는다
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(join(ICONS, name), data);
    console.log(`src-tauri/icons/${name}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
