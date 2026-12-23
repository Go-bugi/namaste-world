import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import fc from 'fast-check';
import {
  COLORS,
  composeSvg,
  decodePng,
  encodeBmp,
  parseFace,
  readIcns,
  readIco,
  replaceIcnsTypes,
  replaceIcoSizes,
} from './app-icon.mjs';

const TAURI = new URL('../src-tauri/', import.meta.url);
const readIcon = (name) => readFileSync(new URL(`icons/${name}`, TAURI));
const readTraySvg = () => readIcon('tray.svg').toString('utf8');

// ---- 형식 명세대로 만든 입력 ----

/** ICO: 머리 6바이트, 항목마다 16바이트 목록, 그림 순서. 256은 너비와 높이를 0으로 적는다 */
function makeIco(entries) {
  const head = Buffer.alloc(6 + entries.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...entries.map((entry) => entry.data)]);
}

/** ICNS: 'icns', 전체 길이, 항목마다 종류와 머리 8바이트를 포함한 길이 */
function makeIcns(entries) {
  const chunks = entries.map(({ type, data }) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** 줄마다 filters의 필터(0~4)를 적용한 RGBA PNG. header로 IHDR의 형식 값만 바꿀 수 있다 */
function makePng({ width, height, rgba }, { filters = [0], idatParts = 1, header = {} } = {}) {
  const { bitDepth = 8, colorType = 6, interlace = 0 } = header;
  const stride = width * 4;
  const rows = Array.from({ length: height }, (_, y) => {
    const filter = filters[y % filters.length];
    const row = Buffer.alloc(stride + 1);
    row[0] = filter;
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? rgba[y * stride + i - 4] : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + i] : 0;
      const upLeft = i >= 4 && y > 0 ? rgba[(y - 1) * stride + i - 4] : 0;
      const predicted = [0, left, up, Math.floor((left + up) / 2), paeth(left, up, upLeft)][filter];
      row[i + 1] = (rgba[y * stride + i] - predicted) & 0xff;
    }
    return row;
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[12] = interlace;
  const packed = deflateSync(Buffer.concat(rows));
  const partSize = Math.ceil(packed.length / idatParts);
  const idats = Array.from({ length: idatParts }, (_, i) =>
    pngChunk('IDAT', packed.subarray(i * partSize, (i + 1) * partSize)),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...idats,
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 24비트 무압축 BMP를 위 줄부터 읽는다 */
function parseBmp(bmp) {
  const offset = bmp.readUInt32LE(10);
  const width = bmp.readInt32LE(18);
  const height = bmp.readInt32LE(22);
  const stride = Math.ceil((width * 3) / 4) * 4;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = offset + (height - 1 - y) * stride + x * 3;
      rgba.set([bmp[from + 2], bmp[from + 1], bmp[from], 255], (y * width + x) * 4);
    }
  }
  return { width, height, rgba, stride, offset };
}

// ---- 그림 살펴보기 ----

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const PALETTE = Object.entries(COLORS).map(([name, hex]) => [name, rgbOf(hex)]);
const pixel = (image, x, y) => [
  ...image.rgba.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4),
];

/** 픽셀을 COLORS의 이름, 투명하면 'clear', 경계에서 섞인 색이면 'mixed'로 바꾼다 */
function nameAt(image, x, y) {
  const [r, g, b, a] = pixel(image, x, y);
  if (a === 0) return 'clear';
  if (a < 250) return 'mixed';
  const found = PALETTE.find(([, rgb]) =>
    rgb.every((value, i) => Math.abs(value - [r, g, b][i]) <= 6),
  );
  return found ? found[0] : 'mixed';
}

/** 한 열을 위에서 아래로 훑어 이어진 같은 색을 하나로 줄인 목록 */
function columnColors(image, x) {
  const names = Array.from({ length: image.height }, (_, y) => nameAt(image, x, y));
  return names.filter((name, i) => name !== names[i - 1]);
}

function pixelsNamed(image, name) {
  const found = [];
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (nameAt(image, x, y) === name) found.push({ x, y });
    }
  }
  return found;
}

function boundsOf(points) {
  assert.ok(points.length > 0, '찾는 색의 픽셀이 있어야 한다');
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  // 1024×1024 그림에서는 인수가 너무 많아지므로 Math.min(...xs) 대신 reduce를 쓴다
  const min = (values) => values.reduce((a, b) => Math.min(a, b));
  const max = (values) => values.reduce((a, b) => Math.max(a, b));
  return { left: min(xs), right: max(xs), top: min(ys), bottom: max(ys) };
}

/** 상하좌우로 이어진 픽셀끼리 묶는다 */
function groupsOf(points) {
  const left = new Map(points.map((p) => [`${p.x},${p.y}`, p]));
  const groups = [];
  for (const start of points) {
    if (!left.delete(`${start.x},${start.y}`)) continue;
    const group = [start];
    for (const { x, y } of group) {
      for (const key of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) {
        const next = left.get(key);
        if (next) {
          left.delete(key);
          group.push(next);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

const windows256 = () => decodePng(readIco(readIcon('icon.ico')).find((e) => e.size === 256).data);
// ic10은 1024×1024 PNG를 담는 ICNS 항목이다
const macos1024 = () =>
  decodePng(readIcns(readIcon('icon.icns')).find((e) => e.type === 'ic10').data);

// ---- 생성기 ----

const bytes = fc.uint8Array({ minLength: 1, maxLength: 40 }).map((array) => Buffer.from(array));
const icoEntries = fc.uniqueArray(
  fc.record(
    { size: fc.constantFrom(16, 24, 32, 48, 64, 256), data: bytes },
    { noNullPrototype: true },
  ),
  { minLength: 1, selector: (entry) => entry.size },
);
const icnsEntries = fc.uniqueArray(
  fc.record(
    { type: fc.constantFrom('is32', 's8mk', 'il32', 'l8mk', 'ic07', 'ic10'), data: bytes },
    { noNullPrototype: true },
  ),
  { minLength: 1, selector: (entry) => entry.type },
);
const images = fc
  .record({ width: fc.integer({ min: 1, max: 6 }), height: fc.integer({ min: 1, max: 6 }) })
  .chain(({ width, height }) =>
    fc
      .uint8Array({ minLength: width * height * 4, maxLength: width * height * 4 })
      .map((rgba) => ({ width, height, rgba: Buffer.from(rgba) })),
  );

describe('parseFace', () => {
  it('FR-ICON-001 시나리오 1: 메뉴 막대 아이콘의 얼굴 도형을 그대로 꺼낸다', () => {
    // 기대값은 tray.svg에 적힌 도형이다
    const face = parseFace(readTraySvg());
    const numbers = (shape) =>
      Object.fromEntries(Object.entries(shape).map(([key, value]) => [key, Number(value)]));

    assert.equal(face.face, 'M7.6 17v8.6c0 4.6 3 7 7 7h6.8c4 0 7-2.4 7-7V17');
    assert.ok(face.hair.startsWith('M6.6 21.4C3 21 1.4 18.2 2 15.3'));
    assert.ok(face.hair.endsWith('-.7 1.6-1.9 2.8-3.7 3.5z'));
    assert.ok(face.mustache.startsWith('M18 25c.9-.9 2-1.2 3.2-1.2'));
    assert.ok(face.mustache.endsWith('1.2 0 2.3.3 3.2 1.2z'));
    assert.deepEqual(face.ears.map(numbers), [
      { cx: 5.6, cy: 23.6, r: 2.5 },
      { cx: 30.4, cy: 23.6, r: 2.5 },
    ]);
    assert.deepEqual(face.eyes.map(numbers), [
      { x: 11.9, y: 18.3, width: 3, height: 4.6, rx: 1.5 },
      { x: 21.1, y: 18.3, width: 3, height: 4.6, rx: 1.5 },
    ]);
  });

  it('FR-ICON-001 시나리오 1: 눈은 파일에 적힌 순서와 상관없이 왼쪽부터다', () => {
    const swapped = readTraySvg()
      .replace('x="11.9"', 'x="LEFT"')
      .replace('x="21.1"', 'x="11.9"')
      .replace('x="LEFT"', 'x="21.1"');
    assert.deepEqual(
      parseFace(swapped).eyes.map((eye) => Number(eye.x)),
      [11.9, 21.1],
    );
  });

  it('FR-ICON-001 시나리오 1: 도형이 하나라도 없으면 Error를 던진다', () => {
    const svg = readTraySvg();
    assert.doesNotThrow(() => parseFace(svg));
    const shapes = svg.match(/<(?:circle|path|rect)\b[^>]*\/>/g);
    // 귀 2, 얼굴 윤곽 1, 머리 1, 눈 2, 콧수염 1
    assert.equal(shapes.length, 7);
    for (const shape of shapes) {
      assert.throws(() => parseFace(svg.replace(shape, '')), Error, `빠진 도형: ${shape}`);
    }
  });
});

describe('composeSvg', () => {
  const tagsOf = (svg) => svg.match(/<[a-z][^>]*>/gi) ?? [];
  const hasTag = (svg, attributes) =>
    tagsOf(svg).some((tag) =>
      Object.entries(attributes).every(([key, value]) =>
        new RegExp(`\\s${key}=["']${String(value).replaceAll('.', '\\.')}["']`).test(tag),
      ),
    );

  for (const variant of ['windows', 'macos', 'sidebar']) {
    it(`FR-ICON-001 시나리오 1: ${variant} 그림은 메뉴 막대 아이콘의 도형을 그대로 쓴다`, () => {
      const face = parseFace(readTraySvg());
      const svg = composeSvg(face, variant);
      for (const d of [face.face, face.hair, face.mustache]) assert.ok(svg.includes(d));
      for (const { cx, cy, r } of face.ears) assert.ok(hasTag(svg, { cx, cy, r }));
      for (const { x, y, width, height, rx } of face.eyes) {
        assert.ok(hasTag(svg, { x, y, width, height, rx }));
      }
    });
  }

  for (const variant of ['windows-small', 'macos-small']) {
    it(`FR-ICON-001: ${variant} 그림은 눈과 콧수염만 바꾸고 머리와 얼굴 윤곽은 그대로 쓴다`, () => {
      const face = parseFace(readTraySvg());
      const svg = composeSvg(face, variant);
      assert.ok(svg.includes(face.face));
      assert.ok(svg.includes(face.hair));
      assert.ok(!svg.includes(face.mustache));
      for (const { x, y, width, height } of face.eyes) {
        assert.ok(!hasTag(svg, { x, y, width, height }));
      }
    });
  }

  for (const variant of ['windows', 'macos', 'windows-small', 'macos-small', 'sidebar']) {
    it(`FR-ICON-002: ${variant} 그림에 머리, 얼굴, 눈, 배경 색을 쓴다`, () => {
      const svg = composeSvg(parseFace(readTraySvg()), variant).toLowerCase();
      for (const hex of ['#5d342c', '#fba64f', '#2a1512', '#fff3e0']) assert.ok(svg.includes(hex));
    });
  }

  it('FR-ICON-007: 정해진 종류가 아니면 Error를 던진다', () => {
    const face = parseFace(readTraySvg());
    assert.doesNotThrow(() => composeSvg(face, 'windows'));
    assert.throws(() => composeSvg(face, 'linux'), Error);
    assert.throws(() => composeSvg(face, undefined), Error);
  });
});

describe('readIco, replaceIcoSizes', () => {
  it('SC-ICON-002: ICO의 항목을 파일에 있는 순서대로 읽고 256도 256으로 읽는다', () => {
    fc.assert(
      fc.property(icoEntries, (entries) => {
        const read = readIco(makeIco(entries));
        assert.deepEqual(
          read.map(({ size, data }) => ({ size, data: Buffer.from(data) })),
          entries,
        );
      }),
    );
  });

  it('SC-ICON-002: ICO가 아니면 Error를 던진다', () => {
    assert.doesNotThrow(() => readIco(makeIco([{ size: 16, data: Buffer.from([1]) }])));
    assert.throws(() => readIco(Buffer.alloc(0)), Error);
    assert.throws(() => readIco(makeIcns([{ type: 'is32', data: Buffer.from([1]) }])), Error);
  });

  it('SC-ICON-001: 고른 크기만 바꾸고 순서와 나머지 그림은 그대로 둔다', () => {
    const ico = makeIco([
      { size: 32, data: Buffer.from('old-32') },
      { size: 16, data: Buffer.from('old-16') },
      { size: 256, data: Buffer.from('old-256') },
    ]);
    const small = makeIco([
      { size: 16, data: Buffer.from('longer-new-16') },
      { size: 32, data: Buffer.from('new-32') },
    ]);
    const before = [Buffer.from(ico), Buffer.from(small)];

    const result = replaceIcoSizes(ico, small, [16]);

    assert.deepEqual(
      readIco(result).map(({ size, data }) => [size, data.toString()]),
      [
        [32, 'old-32'],
        [16, 'longer-new-16'],
        [256, 'old-256'],
      ],
    );
    // 목록에 적힌 길이와 위치가 실제 그림과 맞는지 형식대로 직접 읽어 본다
    assert.equal(result.readUInt16LE(4), 3);
    const at = 6 + 16;
    const start = result.readUInt32LE(at + 12);
    assert.equal(
      result.subarray(start, start + result.readUInt32LE(at + 8)).toString(),
      'longer-new-16',
    );
    assert.deepEqual([ico, small], before);
  });

  it('SC-ICON-001: 어느 쪽에든 바꿀 크기가 없으면 Error를 던진다', () => {
    const both = makeIco([
      { size: 16, data: Buffer.from([1]) },
      { size: 32, data: Buffer.from([2]) },
    ]);
    const only32 = makeIco([{ size: 32, data: Buffer.from([3]) }]);
    assert.doesNotThrow(() => replaceIcoSizes(both, only32, [32]));
    assert.throws(() => replaceIcoSizes(both, only32, [16]), Error);
    assert.throws(() => replaceIcoSizes(only32, both, [16]), Error);
  });
});

describe('readIcns, replaceIcnsTypes', () => {
  it('SC-ICON-002: ICNS의 항목을 파일에 있는 순서대로 머리를 빼고 읽는다', () => {
    fc.assert(
      fc.property(icnsEntries, (entries) => {
        const read = readIcns(makeIcns(entries));
        assert.deepEqual(
          read.map(({ type, data }) => ({ type, data: Buffer.from(data) })),
          entries,
        );
      }),
    );
  });

  it('SC-ICON-002: ICNS가 아니면 Error를 던진다', () => {
    assert.doesNotThrow(() => readIcns(makeIcns([{ type: 'is32', data: Buffer.from([1]) }])));
    assert.throws(() => readIcns(Buffer.alloc(0)), Error);
    assert.throws(() => readIcns(makeIco([{ size: 16, data: Buffer.from([1]) }])), Error);
  });

  it('SC-ICON-001: 고른 종류만 바꾸고 순서와 나머지 그림은 그대로 둔다', () => {
    const icns = makeIcns([
      { type: 'ic10', data: Buffer.from('old-ic10') },
      { type: 'is32', data: Buffer.from('old-is32') },
      { type: 's8mk', data: Buffer.from('old-s8mk') },
      { type: 'il32', data: Buffer.from('old-il32') },
    ]);
    const small = makeIcns([
      { type: 's8mk', data: Buffer.from('new-s8mk-longer') },
      { type: 'il32', data: Buffer.from('new-il32') },
      { type: 'is32', data: Buffer.from('new') },
    ]);
    const before = [Buffer.from(icns), Buffer.from(small)];

    const result = replaceIcnsTypes(icns, small, ['is32', 's8mk']);

    assert.deepEqual(
      result,
      makeIcns([
        { type: 'ic10', data: Buffer.from('old-ic10') },
        { type: 'is32', data: Buffer.from('new') },
        { type: 's8mk', data: Buffer.from('new-s8mk-longer') },
        { type: 'il32', data: Buffer.from('old-il32') },
      ]),
    );
    assert.deepEqual([icns, small], before);
  });

  it('SC-ICON-001: 어느 쪽에든 바꿀 종류가 없으면 Error를 던진다', () => {
    const both = makeIcns([
      { type: 'is32', data: Buffer.from([1]) },
      { type: 's8mk', data: Buffer.from([2]) },
    ]);
    const onlyMask = makeIcns([{ type: 's8mk', data: Buffer.from([3]) }]);
    assert.doesNotThrow(() => replaceIcnsTypes(both, onlyMask, ['s8mk']));
    assert.throws(() => replaceIcnsTypes(both, onlyMask, ['is32']), Error);
    assert.throws(() => replaceIcnsTypes(onlyMask, both, ['is32']), Error);
  });
});

describe('decodePng', () => {
  it('FR-ICON-008: 어떤 줄 필터와 IDAT 개수로 저장한 PNG든 원래 픽셀로 푼다', () => {
    fc.assert(
      fc.property(
        images,
        fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 1, max: 3 }),
        (image, filters, idatParts) => {
          const png = makePng(image, { filters, idatParts });
          const before = Buffer.from(png);
          const decoded = decodePng(png);
          assert.equal(decoded.width, image.width);
          assert.equal(decoded.height, image.height);
          assert.deepEqual(Buffer.from(decoded.rgba), image.rgba);
          assert.deepEqual(png, before);
        },
      ),
    );
  });

  it('FR-ICON-008: 8비트 RGBA, 인터레이스 없는 PNG가 아니면 Error를 던진다', () => {
    const image = { width: 1, height: 1, rgba: Buffer.from([1, 2, 3, 4]) };
    assert.doesNotThrow(() => decodePng(makePng(image)));
    for (const header of [{ bitDepth: 16 }, { colorType: 2 }, { colorType: 3 }, { interlace: 1 }]) {
      assert.throws(() => decodePng(makePng(image, { header })), Error, JSON.stringify(header));
    }
    assert.throws(() => decodePng(Buffer.from('not a png')), Error);
  });
});

describe('encodeBmp', () => {
  it('FR-ICON-008 시나리오 1: 24비트 무압축 BMP로 저장한다', () => {
    const image = { width: 1, height: 1, rgba: Buffer.from([1, 2, 3, 255]) };
    const bmp = encodeBmp(image, { width: 3, height: 5, background: '#fff3e0' });
    assert.equal(bmp.toString('latin1', 0, 2), 'BM');
    // 한 줄은 3픽셀 × 3바이트 = 9바이트를 4의 배수로 맞춘 12바이트. 54 + 12 × 5 = 114
    assert.equal(bmp.length, 114);
    assert.equal(bmp.readUInt32LE(2), 114);
    assert.equal(bmp.readUInt32LE(10), 54);
    assert.equal(bmp.readUInt32LE(14), 40);
    assert.equal(bmp.readInt32LE(18), 3);
    // 높이가 양수면 아래 줄부터 저장한 그림이다
    assert.equal(bmp.readInt32LE(22), 5);
    assert.equal(bmp.readUInt16LE(26), 1);
    assert.equal(bmp.readUInt16LE(28), 24);
    assert.equal(bmp.readUInt32LE(30), 0);
  });

  it('FR-ICON-008 시나리오 1: 그림을 뒤집거나 늘리지 않고 바탕 가운데에 놓는다', () => {
    fc.assert(
      fc.property(
        images,
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 3 }),
        (source, marginX, marginY) => {
          const rgba = Buffer.from(source.rgba);
          for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
          const image = { ...source, rgba };
          const before = Buffer.from(rgba);
          const width = image.width + marginX * 2;
          const height = image.height + marginY * 2;
          const result = parseBmp(encodeBmp(image, { width, height, background: '#fff3e0' }));
          assert.deepEqual([result.width, result.height], [width, height]);
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const [ix, iy] = [x - marginX, y - marginY];
              const inside = ix >= 0 && iy >= 0 && ix < image.width && iy < image.height;
              // #fff3e0 = 255, 243, 224
              const expected = inside ? pixel(image, ix, iy) : [255, 243, 224, 255];
              assert.deepEqual(pixel(result, x, y), expected);
            }
          }
          assert.deepEqual(rgba, before);
        },
      ),
    );
  });

  it('FR-ICON-008 시나리오 1: 반투명 픽셀은 바탕색과 섞는다', () => {
    const image = { width: 2, height: 1, rgba: Buffer.from([0, 100, 200, 0, 0, 0, 0, 51]) };
    const result = parseBmp(encodeBmp(image, { width: 2, height: 1, background: '#ff6400' }));
    // 완전히 투명하면 바탕색 #ff6400 = 255, 100, 0
    assert.deepEqual(pixel(result, 0, 0), [255, 100, 0, 255]);
    // 51/255 = 20%의 검정이므로 바탕의 80%: 204, 80, 0. 반올림 방식 차이 1은 허용한다
    const mixed = pixel(result, 1, 0);
    [204, 80, 0].forEach((value, i) => assert.ok(Math.abs(mixed[i] - value) <= 1));
  });

  it('FR-ICON-008 시나리오 1: 그림이 바탕보다 크면 Error를 던진다', () => {
    const image = { width: 2, height: 2, rgba: Buffer.alloc(16, 255) };
    assert.doesNotThrow(() => encodeBmp(image, { width: 2, height: 2, background: '#fff3e0' }));
    assert.throws(() => encodeBmp(image, { width: 1, height: 2, background: '#fff3e0' }), Error);
    assert.throws(() => encodeBmp(image, { width: 2, height: 1, background: '#fff3e0' }), Error);
  });
});

describe('src-tauri/icons에 커밋한 파일', () => {
  /** 얼굴 가운데 열: 머리, 이마, 콧수염, 턱, 윤곽선 순서이고 살색 사이에 이음매가 없다 */
  function assertFilledFace(image) {
    const hair = boundsOf(pixelsNamed(image, 'hair'));
    const colors = columnColors(image, Math.round((hair.left + hair.right) / 2));
    assert.deepEqual(
      colors.filter((name) => name !== 'mixed' && name !== 'clear'),
      ['background', 'hair', 'skin', 'hair', 'skin', 'hair', 'background'],
    );
    assert.ok(!colors.join(' ').includes('skin mixed skin'), colors.join(' '));
  }

  it('FR-ICON-002 시나리오 1: Windows 256×256 그림의 얼굴 안쪽이 틈 없이 한 가지 주황이다', () => {
    assertFilledFace(windows256());
  });

  it('FR-ICON-002 시나리오 1: macOS 1024×1024 그림의 얼굴 안쪽이 틈 없이 한 가지 주황이다', () => {
    assertFilledFace(macos1024());
  });

  it('FR-ICON-002 시나리오 3: 둥근 모서리 바깥은 투명하다', () => {
    for (const [image, inset] of [
      [windows256(), 0],
      [macos1024(), 100],
    ]) {
      const last = image.width - 1 - inset;
      for (const [x, y] of [
        [inset, inset],
        [last, inset],
        [inset, last],
        [last, last],
      ]) {
        assert.equal(nameAt(image, x, y), 'clear', `(${x}, ${y})`);
      }
    }
  });

  it('FR-ICON-007 시나리오 1: Windows 256×256 그림의 배경이 네 가장자리에 닿는다', () => {
    const image = windows256();
    assert.deepEqual([image.width, image.height], [256, 256]);
    for (const [x, y] of [
      [128, 0],
      [128, 255],
      [0, 128],
      [255, 128],
    ]) {
      assert.equal(nameAt(image, x, y), 'background', `(${x}, ${y})`);
    }
  });

  it('FR-ICON-007 시나리오 2: macOS 1024×1024 그림의 배경은 824픽셀이고 여백이 100픽셀이다', () => {
    const image = macos1024();
    assert.deepEqual([image.width, image.height], [1024, 1024]);
    // 배경은 100번째부터 923번째 픽셀까지다(100 + 824 - 1)
    for (const [outside, inside] of [
      [99, 100],
      [924, 923],
    ]) {
      assert.equal(nameAt(image, outside, 512), 'clear');
      assert.equal(nameAt(image, inside, 512), 'background');
      assert.equal(nameAt(image, 512, outside), 'clear');
      assert.equal(nameAt(image, 512, inside), 'background');
    }
  });

  it('SC-ICON-001 시나리오 1: ICO와 ICNS에 16×16 그림이 있다', () => {
    assert.ok(readIco(readIcon('icon.ico')).some((entry) => entry.size === 16));
    const types = readIcns(readIcon('icon.icns')).map((entry) => entry.type);
    assert.ok(types.includes('is32') && types.includes('s8mk'));
  });

  it('SC-ICON-001: 알림 영역 그림에서 머리, 두 눈, 콧수염이 서로 붙지 않는다', () => {
    const image = decodePng(readIcon('tray-color.png'));
    assert.deepEqual([image.width, image.height], [32, 32]);

    const eyes = groupsOf(pixelsNamed(image, 'eye'))
      .map(boundsOf)
      .sort((a, b) => a.left - b.left);
    // 16×16에서 1×2인 눈을 두 배로 뽑았으므로 2×4다
    assert.deepEqual(
      eyes.map((eye) => [eye.right - eye.left + 1, eye.bottom - eye.top + 1]),
      [
        [2, 4],
        [2, 4],
      ],
    );

    const inkOf = (x) =>
      columnColors(image, x).filter((name) => ['hair', 'skin', 'eye'].includes(name));
    for (const eye of eyes) {
      for (const x of [eye.left, eye.right]) {
        assert.deepEqual(inkOf(x).slice(0, 4), ['hair', 'skin', 'eye', 'skin']);
      }
    }
    const between = Array.from(
      { length: eyes[1].left - eyes[0].right - 1 },
      (_, i) => eyes[0].right + 1 + i,
    );
    assert.ok(between.some((x) => inkOf(x).slice(0, 3).join() === 'hair,skin,hair'));
  });

  it('SC-ICON-002: PNG 파일은 이름에 적힌 크기다', () => {
    for (const [name, size] of [
      ['32x32.png', 32],
      ['128x128.png', 128],
      ['128x128@2x.png', 256],
    ]) {
      const image = decodePng(readIcon(name));
      assert.deepEqual([image.width, image.height], [size, size], name);
      assert.ok(pixelsNamed(image, 'skin').length > 0, `${name}에 얼굴색이 있어야 한다`);
    }
  });

  it('FR-ICON-008 시나리오 1: 설치 화면 그림은 크림색 바탕에 얼굴이 온전히 들어 있다', () => {
    const image = parseBmp(readIcon('installer-sidebar.bmp'));
    assert.deepEqual([image.width, image.height], [164, 314]);
    for (const [x, y] of [
      [0, 0],
      [163, 0],
      [0, 313],
      [163, 313],
    ]) {
      assert.equal(nameAt(image, x, y), 'background', `(${x}, ${y})`);
    }
    const { left, right, top, bottom } = boundsOf(pixelsNamed(image, 'hair'));
    assert.ok(left > 0 && top > 0 && right < 163 && bottom < 313, '얼굴이 잘리지 않아야 한다');
    // tray.svg에서 머리와 윤곽선은 가로 약 32.1, 세로 약 31.8이라 가로세로 비율이 약 1.01이다
    const ratio = (right - left + 1) / (bottom - top + 1);
    assert.ok(Math.abs(ratio - 1.01) < 0.05, `가로세로 비율: ${ratio}`);
  });
});

describe('tauri.conf.json의 Windows 설치 설정', () => {
  const readNsis = () =>
    JSON.parse(readFileSync(new URL('tauri.conf.json', TAURI), 'utf8')).bundle.windows?.nsis;

  it('FR-ICON-004 시나리오 2: 설치 파일이 앱 아이콘을 쓴다', () => {
    assert.equal(readNsis()?.installerIcon, 'icons/icon.ico');
  });

  it('FR-ICON-006 시나리오 1: 제거 프로그램이 앱 아이콘을 쓴다', () => {
    assert.equal(readNsis()?.uninstallerIcon, 'icons/icon.ico');
  });

  it('FR-ICON-008 시나리오 1: 설치 화면이 캐릭터 얼굴 그림을 쓴다', () => {
    assert.equal(readNsis()?.sidebarImage, 'icons/installer-sidebar.bmp');
  });
});
