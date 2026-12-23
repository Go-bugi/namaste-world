/**
 * 앱 아이콘을 만드는 계산. 파일을 읽거나 쓰지 않는다. 실행은 `build-app-icon.mjs`가 맡는다.
 */

import { inflateSync } from 'node:zlib';

/** 아이콘 색. FR-ICON-002의 값 */
export const COLORS = {
  hair: '#5d342c', // 머리, 콧수염, 얼굴 윤곽선
  skin: '#fba64f', // 얼굴, 귀
  eye: '#2a1512',
  background: '#fff3e0',
};

// ---------------------------------------------------------------- SVG

/** 태그 하나의 속성을 { 이름: 값 }으로 읽는다. */
function attributesOf(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]),
  );
}

/** svg에서 name 태그를 모두 찾아 속성으로 읽는다. */
function elementsOf(svg, name) {
  return [...svg.matchAll(new RegExp(`<${name}\\s[^>]*>`, 'g'))].map(([tag]) => attributesOf(tag));
}

/** 속성 가운데 names만 숫자로 바꿔 꺼낸다. */
function numbersOf(attributes, names) {
  const entries = names.map((name) => [name, Number(attributes[name])]);
  if (entries.some(([, value]) => !Number.isFinite(value))) {
    throw new Error(`숫자 속성이 없습니다: ${names.join(', ')}`);
  }
  return Object.fromEntries(entries);
}

/**
 * tray.svg 본문에서 얼굴 도형을 꺼낸다. face, hair, mustache는 path의 d 값,
 * ears는 { cx, cy, r } 두 개, eyes는 { x, y, width, height, rx } 두 개다(왼쪽부터).
 * 도형이 하나라도 없으면 Error를 던진다.
 */
export function parseFace(traySvg) {
  const paths = elementsOf(traySvg, 'path').map((path) => path.d);
  const ears = elementsOf(traySvg, 'circle').map((ear) => numbersOf(ear, ['cx', 'cy', 'r']));
  const eyes = elementsOf(traySvg, 'rect').map((eye) =>
    numbersOf(eye, ['x', 'y', 'width', 'height', 'rx']),
  );
  if (paths.length !== 3 || paths.some((d) => !d) || ears.length !== 2 || eyes.length !== 2) {
    throw new Error('tray.svg에 path 3개, circle 2개, rect 2개가 있어야 합니다');
  }
  const [face, hair, mustache] = paths;
  return {
    face,
    hair,
    mustache,
    ears: ears.sort((a, b) => a.cx - b.cx),
    eyes: eyes.sort((a, b) => a.x - b.x),
  };
}

/** 얼굴 좌표(36×36)에서 머리카락에 가려지는 높이. 얼굴 안쪽을 여기까지 칠해 이마를 메운다. */
const FOREHEAD_Y = 11;

/** 얼굴을 그림 가운데에 놓는 변환. 18, 17.4는 얼굴 좌표에서 얼굴의 가운데다. */
const centered = (scale) => `translate(512 512) scale(${scale}) translate(-18 -17.4)`;

/**
 * 그림별 배치. background는 배경 사각형, transform은 얼굴 좌표를 옮기는 변환이다.
 * eyes와 mustache가 있으면 원본 도형 대신 픽셀에 맞춘 사각형을 그린다. 이때 좌표 1이 16×16 그림의 1픽셀이다.
 */
const LAYOUTS = {
  windows: {
    size: 1024,
    background: { x: 0, y: 0, width: 1024, height: 1024, rx: 230 },
    transform: centered(26),
  },
  macos: {
    size: 1024,
    background: { x: 100, y: 100, width: 824, height: 824, rx: 185 },
    transform: centered(21),
  },
  sidebar: {
    size: 1024,
    background: { x: 0, y: 0, width: 1024, height: 1024, rx: 0 },
    transform: centered(26),
  },
  // 배율은 얼굴 윤곽선이 1픽셀 굵기로 픽셀 칸에 맞는 값이다
  'windows-small': {
    size: 16,
    background: { x: 0, y: 0, width: 16, height: 16, rx: 3.5 },
    transform: 'translate(0.2115 0.394) scale(0.4327)',
    eyes: [
      { x: 5, y: 8, width: 1, height: 2 },
      { x: 10, y: 8, width: 1, height: 2 },
    ],
    mustache: { x: 5, y: 11, width: 6, height: 2, rx: 1 },
  },
  'macos-small': {
    size: 16,
    background: { x: 1, y: 1, width: 14, height: 14, rx: 3.1 },
    transform: 'translate(1.943 1.53) scale(0.3365)',
    eyes: [
      { x: 6, y: 7, width: 1, height: 2 },
      { x: 9, y: 7, width: 1, height: 2 },
    ],
    mustache: { x: 6, y: 10, width: 4, height: 1 },
  },
};

/** 속성을 채운 닫힌 태그 하나를 만든다. */
function element(name, attributes) {
  const text = Object.entries(attributes).map(([key, value]) => ` ${key}="${value}"`);
  return `<${name}${text.join('')}/>`;
}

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
export function composeSvg(face, variant) {
  if (!Object.hasOwn(LAYOUTS, variant)) throw new Error(`모르는 아이콘 종류입니다: ${variant}`);
  const { size, background, transform, eyes, mustache } = LAYOUTS[variant];
  const { hair, skin, eye } = COLORS;
  const startX = /^M\s*([\d.]+)/.exec(face.face)?.[1];
  if (startX === undefined) throw new Error('얼굴 path가 M으로 시작해야 합니다');

  const head = [
    ...face.ears.map((ear) => element('circle', { ...ear, fill: skin })),
    // 이마까지 한 path로 칠한다. 따로 칠하면 경계에 이음매 선이 비친다
    element('path', { d: `${face.face}V${FOREHEAD_Y}H${startX}Z`, fill: skin }),
    element('path', { d: face.face, fill: 'none', stroke: hair, 'stroke-width': 2.4 }),
    element('path', { d: face.hair, fill: hair }),
  ];
  const eyeTags = (eyes ?? face.eyes).map((shape) => element('rect', { ...shape, fill: eye }));
  const mustacheTag = mustache
    ? element('rect', { ...mustache, fill: hair })
    : element('path', { d: face.mustache, fill: hair });
  // 픽셀에 맞춘 도형은 이미 그림 좌표라서 변환 밖에 둔다
  const inFace = [...head, ...(eyes ? [] : eyeTags), ...(mustache ? [] : [mustacheTag])];
  const onPixels = [...(eyes ? eyeTags : []), ...(mustache ? [mustacheTag] : [])];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 ${size} ${size}">`,
    element('rect', { ...background, fill: COLORS.background }),
    `<g transform="${transform}">`,
    ...inFace,
    '</g>',
    ...onPixels,
    '</svg>',
  ].join('\n');
}

// ---------------------------------------------------------------- ICO, ICNS

const ICO_HEADER = 6;
const ICO_ENTRY = 16;

/** ICO의 항목 목록. 파일에 있는 순서대로 [{ size, data }]. 256은 size 256으로 읽는다. ICO가 아니면 Error */
export function readIco(ico) {
  return icoEntries(ico).map(({ size, data }) => ({ size, data }));
}

/** readIco의 값에 항목 머리(색 수, 비트 수 등 앞 8바이트)를 더한 목록 */
function icoEntries(ico) {
  if (ico.length < ICO_HEADER || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) {
    throw new Error('ICO 파일이 아닙니다');
  }
  const count = ico.readUInt16LE(4);
  if (ico.length < ICO_HEADER + count * ICO_ENTRY) throw new Error('ICO 항목 목록이 잘렸습니다');
  return Array.from({ length: count }, (_, index) => {
    const at = ICO_HEADER + index * ICO_ENTRY;
    const length = ico.readUInt32LE(at + 8);
    const offset = ico.readUInt32LE(at + 12);
    if (offset + length > ico.length) throw new Error('ICO 그림이 잘렸습니다');
    return {
      size: ico[at] || 256, // 한 바이트라 256은 0으로 적혀 있다
      head: ico.subarray(at, at + 8),
      data: ico.subarray(offset, offset + length),
    };
  });
}

function writeIco(entries) {
  const header = Buffer.alloc(ICO_HEADER);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const start = ICO_HEADER + entries.length * ICO_ENTRY;
  const list = entries.map(({ head, data }, index) => {
    const before = entries.slice(0, index).reduce((sum, entry) => sum + entry.data.length, 0);
    const position = Buffer.alloc(8);
    position.writeUInt32LE(data.length, 0);
    position.writeUInt32LE(start + before, 4);
    return Buffer.concat([head, position]);
  });
  return Buffer.concat([header, ...list, ...entries.map((entry) => entry.data)]);
}

/** entries에서 key 값이 wanted에 든 항목을 replacement의 같은 항목으로 바꾼다. 어느 쪽에든 없으면 Error */
function replaceEntries(entries, replacement, wanted, key) {
  for (const value of wanted) {
    const missing = [entries, replacement].some((list) => !list.some((e) => e[key] === value));
    if (missing) throw new Error(`아이콘에 ${value} 항목이 없습니다`);
  }
  return entries.map((entry) =>
    wanted.includes(entry[key]) ? replacement.find((e) => e[key] === entry[key]) : entry,
  );
}

/** ico에서 sizes에 든 크기의 그림만 replacement의 같은 크기 그림으로 바꾼 새 ICO. 순서와 나머지 항목은 그대로다. 어느 쪽에든 그 크기가 없으면 Error */
export function replaceIcoSizes(ico, replacement, sizes) {
  return writeIco(replaceEntries(icoEntries(ico), icoEntries(replacement), sizes, 'size'));
}

const ICNS_HEADER = 8;

/** ICNS의 항목 목록. 파일에 있는 순서대로 [{ type, data }]. type은 'is32' 같은 네 글자, data는 머리 8바이트를 뺀 내용이다. ICNS가 아니면 Error */
export function readIcns(icns) {
  if (icns.length < ICNS_HEADER || icns.toString('latin1', 0, 4) !== 'icns') {
    throw new Error('ICNS 파일이 아닙니다');
  }
  const entries = [];
  let at = ICNS_HEADER;
  while (at < icns.length) {
    const length = at + ICNS_HEADER <= icns.length ? icns.readUInt32BE(at + 4) : 0;
    if (length < ICNS_HEADER || at + length > icns.length)
      throw new Error('ICNS 항목이 잘렸습니다');
    entries.push({
      type: icns.toString('latin1', at, at + 4),
      data: icns.subarray(at + ICNS_HEADER, at + length),
    });
    at += length;
  }
  return entries;
}

function icnsBlock(type, data) {
  const head = Buffer.alloc(ICNS_HEADER);
  head.write(type, 0, 'latin1');
  head.writeUInt32BE(ICNS_HEADER + data.length, 4);
  return Buffer.concat([head, data]);
}

/** icns에서 types에 든 종류만 replacement의 같은 종류로 바꾼 새 ICNS. 나머지 규칙은 replaceIcoSizes와 같다 */
export function replaceIcnsTypes(icns, replacement, types) {
  const entries = replaceEntries(readIcns(icns), readIcns(replacement), types, 'type');
  return icnsBlock('icns', Buffer.concat(entries.map(({ type, data }) => icnsBlock(type, data))));
}

// ---------------------------------------------------------------- PNG, BMP

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunks(png) {
  const chunks = [];
  let at = PNG_SIGNATURE.length;
  while (at + 12 <= png.length) {
    const length = png.readUInt32BE(at);
    chunks.push({
      type: png.toString('latin1', at + 4, at + 8),
      data: png.subarray(at + 8, at + 8 + length),
    });
    at += 12 + length;
  }
  return chunks;
}

/** PNG 필터 4번(Paeth)의 예측값 */
function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const [dLeft, dUp, dUpLeft] = [left, up, upLeft].map((value) => Math.abs(estimate - value));
  if (dLeft <= dUp && dLeft <= dUpLeft) return left;
  return dUp <= dUpLeft ? up : upLeft;
}

/** 필터 번호별 예측값. 인수는 왼쪽, 위, 왼쪽 위 픽셀의 같은 채널 값이다. */
const PREDICTORS = [
  () => 0,
  (left) => left,
  (_left, up) => up,
  (left, up) => (left + up) >> 1,
  paeth,
];

/** 8비트 RGBA, 인터레이스 없는 PNG를 푼다. { width, height, rgba }. rgba는 위 줄부터 픽셀당 4바이트. 다른 형식이면 Error */
export function decodePng(png) {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('PNG 파일이 아닙니다');
  const chunks = pngChunks(png);
  const header = chunks.find((chunk) => chunk.type === 'IHDR')?.data;
  if (header?.length !== 13) throw new Error('PNG 머리가 없습니다');
  const [depth, color, , , interlace] = header.subarray(8);
  if (depth !== 8 || color !== 6 || interlace !== 0) {
    throw new Error('8비트 RGBA, 인터레이스 없는 PNG만 읽습니다');
  }

  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const stride = width * 4;
  const raw = inflateSync(
    Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)),
  );
  if (raw.length !== (stride + 1) * height) throw new Error('PNG 그림 데이터가 잘렸습니다');

  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const predict = PREDICTORS[raw[y * (stride + 1)]];
    if (!predict) throw new Error('모르는 PNG 필터입니다');
    for (let x = 0; x < stride; x += 1) {
      const at = y * stride + x;
      const left = x >= 4 ? rgba[at - 4] : 0;
      const up = y > 0 ? rgba[at - stride] : 0;
      const upLeft = x >= 4 && y > 0 ? rgba[at - stride - 4] : 0;
      rgba[at] = raw[y * (stride + 1) + 1 + x] + predict(left, up, upLeft);
    }
  }
  return { width, height, rgba };
}

const BMP_HEADER = 54;

/**
 * 그림을 width×height 바탕 가운데에 놓은 24비트 무압축 BMP(BITMAPINFOHEADER, 아래 줄부터 저장).
 * background는 '#rrggbb'이고, 반투명 픽셀은 바탕색과 섞는다. 그림이 바탕보다 크면 Error
 */
export function encodeBmp(image, { width, height, background }) {
  if (image.width > width || image.height > height) throw new Error('그림이 바탕보다 큽니다');
  const base = [1, 3, 5].map((at) => Number.parseInt(background.slice(at, at + 2), 16));
  const offsetX = Math.floor((width - image.width) / 2);
  const offsetY = Math.floor((height - image.height) / 2);
  const stride = Math.ceil((width * 3) / 4) * 4; // 한 줄은 4바이트 배수여야 한다

  /** 바탕 좌표 (x, y)의 [r, g, b] */
  const colorAt = (x, y) => {
    const [ix, iy] = [x - offsetX, y - offsetY];
    if (ix < 0 || iy < 0 || ix >= image.width || iy >= image.height) return base;
    const at = (iy * image.width + ix) * 4;
    const alpha = image.rgba[at + 3] / 255;
    return base.map((value, i) => Math.round(image.rgba[at + i] * alpha + value * (1 - alpha)));
  };

  const bmp = Buffer.alloc(BMP_HEADER + stride * height);
  bmp.write('BM', 0, 'latin1');
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(BMP_HEADER, 10);
  bmp.writeUInt32LE(40, 14); // BITMAPINFOHEADER 크기
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22); // 양수면 아래 줄부터 저장한다
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = colorAt(x, y);
      bmp.set([b, g, r], BMP_HEADER + (height - 1 - y) * stride + x * 3);
    }
  }
  return bmp;
}
