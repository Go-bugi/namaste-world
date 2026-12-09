/**
 * Mixamo에서 받은 FBX 애니메이션을 buddy.glb 뼈대에 맞춰 옮기고, 애니메이션만 담은 glb로 저장한다.
 * 개발할 때 한 번 돌리고 결과 파일만 앱에 넣는다. 앱 실행 중에는 변환하지 않는다.
 *
 *   node scripts/retarget-mixamo.mjs <source.fbx> <target.glb> <out.glb> [옵션]
 *
 * 옵션
 *   --name <이름>        결과 클립 이름 (기본: Typing)
 *   --seat-clip <이름>   엉덩이 위치를 맞출 target.glb의 클립. 그 클립 마지막 프레임의 엉덩이 위치에 평균을 맞춘다
 *   --seat <x,y,z>       엉덩이 평균 위치를 이 값(엉덩이 부모 뼈 기준)에 맞춘다. --seat-clip보다 먼저 쓴다
 *   --loop <최소>-<최대>  반복이 자연스러운 구간을 이 길이(초) 안에서 찾아 잘라낸다 (기본: 3-6)
 *   --range <시작>-<끝>   반복 구간을 찾지 않고 이 구간(초)을 그대로 잘라 한 번 재생할 클립으로 만든다.
 *                        이때 --seat, --seat-clip은 평균 대신 첫 프레임의 엉덩이 위치를 맞춘다
 *   --stand-y <y>        --range와 함께 쓴다. 첫 프레임 높이는 두고 마지막 프레임이 이 높이가 되도록
 *                        엉덩이 높이를 비례해 줄이거나 늘린다. 앉았다가 일어서는 클립을 좌판 높이에 맞출 때 쓴다
 *   --fps <값>           샘플링 빠르기 (기본: 30)
 *
 * buddy(Meshy 리그)와 Mixamo는 뼈 이름은 같지만 기본 자세(A자세와 T자세)와 뼈의 로컬 축이 다르다.
 * 그래서 회전값을 그대로 복사하지 않고, 원본 뼈가 기본 자세에서 움직인 만큼의 월드 회전을 buddy 뼈에 적용한다.
 * 팔다리는 먼저 buddy 뼈를 Mixamo 기본 자세의 방향으로 돌려 둔 뒤 적용해, A자세와 T자세의 차이만큼 팔이 더 내려가지 않게 한다.
 */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { AnimationMixer, Group, Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

/** 방향을 Mixamo 기본 자세에 맞춰 돌려 둘 뼈와, 방향을 잴 때 쓰는 자식 뼈. */
const SWING_BONES = {
  LeftShoulder: 'LeftArm',
  LeftArm: 'LeftForeArm',
  LeftForeArm: 'LeftHand',
  RightShoulder: 'RightArm',
  RightArm: 'RightForeArm',
  RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg',
  LeftLeg: 'LeftFoot',
  RightUpLeg: 'RightLeg',
  RightLeg: 'RightFoot',
};

/** 자기 방향을 재지 않고 부모 뼈의 보정을 그대로 따르는 뼈. 손목과 발목의 꺾인 각도를 buddy 기본 자세대로 둔다. */
const FOLLOW_PARENT = {
  LeftHand: 'LeftForeArm',
  RightHand: 'RightForeArm',
  LeftFoot: 'LeftLeg',
  RightFoot: 'RightLeg',
};

const PREFIX = 'mixamorig';
const HIPS = `${PREFIX}Hips`;

/** three.js가 노드 이름에서 빼는 문자를 똑같이 뺀다. `mixamorig:Hips`는 `mixamorigHips`가 된다. */
const sanitize = (name) => name.replace(/\s/g, '_').replace(/[[\].:/]/g, '');

const short = (name) => name.slice(PREFIX.length);

function readGlb(path) {
  const buf = fs.readFileSync(path);
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString());
  const binStart = 20 + jsonLength + 8;
  const bin = buf.subarray(binStart, binStart + buf.readUInt32LE(20 + jsonLength));
  return { json, bin };
}

/** glb의 노드 계층을 Object3D로 만든다. 메시와 재질은 읽지 않는다. */
function nodeTree(json) {
  const objects = json.nodes.map((node) => {
    const o = new Object3D();
    o.name = sanitize(node.name ?? '');
    if (node.translation) o.position.fromArray(node.translation);
    if (node.rotation) o.quaternion.fromArray(node.rotation);
    if (node.scale) o.scale.fromArray(node.scale);
    return o;
  });
  json.nodes.forEach((node, i) => (node.children ?? []).forEach((c) => objects[i].add(objects[c])));
  const root = new Group();
  objects.filter((o) => !o.parent).forEach((o) => root.add(o));
  root.updateMatrixWorld(true);
  return root;
}

/** 클립 clipName에서 엉덩이 위치 트랙의 마지막 값을 읽는다. */
function lastHipsPosition({ json, bin }, clipName) {
  const animation = json.animations?.find((a) => a.name === clipName);
  if (!animation) throw new Error(`target에 ${clipName} 클립이 없습니다`);
  const channel = animation.channels.find(
    (c) => c.target.path === 'translation' && sanitize(json.nodes[c.target.node].name) === HIPS,
  );
  if (!channel) throw new Error(`${clipName} 클립에 엉덩이 위치 트랙이 없습니다`);
  const accessor = json.accessors[animation.samplers[channel.sampler].output];
  const view = json.bufferViews[accessor.bufferView];
  const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = view.byteStride ?? 12;
  const at = offset + (accessor.count - 1) * stride;
  return new Vector3(bin.readFloatLE(at), bin.readFloatLE(at + 4), bin.readFloatLE(at + 8));
}

const worldQuat = (o) => o.getWorldQuaternion(new Quaternion());
const worldPos = (o) => new Vector3().setFromMatrixPosition(o.matrixWorld);
const direction = (from, to) => worldPos(to).sub(worldPos(from)).normalize();

/** root 아래 뼈를 부모가 먼저 오는 순서로 모은다. */
function bonesInOrder(root, keep) {
  const result = [];
  root.traverse((o) => {
    if (keep(o)) result.push(o);
  });
  return result;
}

/**
 * 각 프레임의 자세 거리. 뼈마다 회전 각도 차이를 더하고 엉덩이 위치 차이를 엉덩이 높이 대비 비율로 더한다.
 * 반복 구간을 찾을 때 시작과 끝 프레임이 얼마나 닮았는지 잰다.
 */
function poseDistance(a, b, hipsHeight) {
  let sum = 0;
  for (let i = 0; i < a.quats.length; i++) sum += a.quats[i].angleTo(b.quats[i]);
  return sum + a.hips.distanceTo(b.hips) / hipsHeight;
}

/** [최소, 최대] 프레임 길이 안에서 시작과 끝 자세가 가장 닮은 구간을 찾는다. */
function bestLoop(frames, minFrames, maxFrames, hipsHeight) {
  let best = { start: 0, end: Math.min(maxFrames, frames.length - 1), distance: Infinity };
  for (let start = 0; start < frames.length; start++) {
    for (
      let end = start + minFrames;
      end <= Math.min(start + maxFrames, frames.length - 1);
      end++
    ) {
      const distance = poseDistance(frames[start], frames[end], hipsHeight);
      if (distance < best.distance) best = { start, end, distance };
    }
  }
  return best;
}

/** 키프레임 배열로 애니메이션만 담은 glb를 만든다. 노드는 뼈 이름만 가진 빈 노드다. */
function writeAnimationGlb(path, name, boneNames, times, quatTracks, hipsTrack) {
  const chunks = [];
  let byteLength = 0;
  const bufferViews = [];
  const accessors = [];
  const addAccessor = (array, type, extra = {}) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length });
    chunks.push(bytes);
    byteLength += bytes.length;
    const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    accessors.push({
      bufferView: bufferViews.length - 1,
      componentType: 5126,
      count: array.length / size,
      type,
      ...extra,
    });
    return accessors.length - 1;
  };

  const input = addAccessor(times, 'SCALAR', { min: [times[0]], max: [times[times.length - 1]] });
  const samplers = [];
  const channels = [];
  boneNames.forEach((boneName, node) => {
    samplers.push({ input, output: addAccessor(quatTracks[node], 'VEC4') });
    channels.push({ sampler: samplers.length - 1, target: { node, path: 'rotation' } });
  });
  const hipsNode = boneNames.indexOf(HIPS);
  samplers.push({ input, output: addAccessor(hipsTrack, 'VEC3') });
  channels.push({ sampler: samplers.length - 1, target: { node: hipsNode, path: 'translation' } });

  const json = {
    asset: { version: '2.0', generator: 'scripts/retarget-mixamo.mjs' },
    scene: 0,
    scenes: [{ nodes: boneNames.map((_, i) => i) }],
    // glb에서 읽은 이름과 같도록 `mixamorig:` 형태로 되돌린다
    nodes: boneNames.map((boneName) => ({ name: `${PREFIX}:${short(boneName)}` })),
    animations: [{ name, samplers, channels }],
    buffers: [{ byteLength }],
    bufferViews,
    accessors,
  };

  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const jsonChunk = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const binChunk = pad(Buffer.concat(chunks), 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const chunkHeader = (length, type) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(length, 0);
    h.writeUInt32LE(type, 4);
    return h;
  };
  fs.writeFileSync(
    path,
    Buffer.concat([
      header,
      chunkHeader(jsonChunk.length, 0x4e4f534a),
      jsonChunk,
      chunkHeader(binChunk.length, 0x004e4942),
      binChunk,
    ]),
  );
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string', default: 'Typing' },
      'seat-clip': { type: 'string' },
      seat: { type: 'string' },
      loop: { type: 'string', default: '3-6' },
      range: { type: 'string' },
      'stand-y': { type: 'string' },
      fps: { type: 'string', default: '30' },
    },
  });
  const [sourcePath, targetPath, outPath] = positionals;
  if (!outPath) {
    console.error(
      '사용법: node scripts/retarget-mixamo.mjs <source.fbx> <target.glb> <out.glb> [옵션]',
    );
    process.exit(1);
  }
  const fps = Number(values.fps);
  const [loopMin, loopMax] = values.loop.split('-').map(Number);

  const fbxBuffer = fs.readFileSync(sourcePath);
  const source = new FBXLoader().parse(
    fbxBuffer.buffer.slice(fbxBuffer.byteOffset, fbxBuffer.byteOffset + fbxBuffer.byteLength),
    '',
  );
  const clip = source.animations[0];
  if (!clip) throw new Error('FBX에 애니메이션이 없습니다');
  source.updateMatrixWorld(true);

  const glb = readGlb(targetPath);
  const target = nodeTree(glb.json);

  // 두 뼈대에 모두 있는 뼈만 옮긴다. 끝을 표시하는 _End 뼈는 움직이지 않으므로 뺀다
  const targetBones = bonesInOrder(
    target,
    (o) => o.name.startsWith(PREFIX) && !o.name.endsWith('_End') && source.getObjectByName(o.name),
  );
  const sourceOf = new Map(targetBones.map((t) => [t, source.getObjectByName(t.name)]));

  // 기본 자세에서의 보정 회전. 프레임마다 target 월드 회전 = source 월드 회전 · 보정
  const swing = new Map();
  for (const t of targetBones) {
    const childName = SWING_BONES[short(t.name)];
    if (!childName) continue;
    const tChild = target.getObjectByName(PREFIX + childName);
    const sChild = source.getObjectByName(PREFIX + childName);
    swing.set(
      short(t.name),
      new Quaternion().setFromUnitVectors(direction(t, tChild), direction(sourceOf.get(t), sChild)),
    );
  }
  const correction = new Map(
    targetBones.map((t) => {
      const s = swing.get(short(t.name)) ?? swing.get(FOLLOW_PARENT[short(t.name)]);
      const targetRest = s ? s.clone().multiply(worldQuat(t)) : worldQuat(t);
      return [t, worldQuat(sourceOf.get(t)).invert().multiply(targetRest)];
    }),
  );

  const targetHips = target.getObjectByName(HIPS);
  const sourceHips = source.getObjectByName(HIPS);
  const hipsHeight = worldPos(targetHips).y;
  const hipsScale = hipsHeight / worldPos(sourceHips).y;
  const hipsParentInverse = new Matrix4().copy(targetHips.parent.matrixWorld).invert();

  // 원본 클립을 fps로 샘플링해 프레임마다 buddy 뼈의 로컬 회전과 엉덩이 위치를 구한다
  const mixer = new AnimationMixer(source);
  mixer.clipAction(clip).play();
  const frameCount = Math.floor(clip.duration * fps) + 1;
  const frames = [];
  for (let f = 0; f < frameCount; f++) {
    mixer.setTime(Math.min(f / fps, clip.duration));
    source.updateMatrixWorld(true);
    const worlds = new Map();
    const quats = targetBones.map((t) => {
      const world = worldQuat(sourceOf.get(t)).multiply(correction.get(t));
      worlds.set(t, world);
      const parentWorld = worlds.get(t.parent) ?? worldQuat(t.parent);
      return parentWorld.clone().invert().multiply(world);
    });
    const hips = worldPos(sourceHips).multiplyScalar(hipsScale).applyMatrix4(hipsParentInverse);
    frames.push({ quats, hips });
  }

  const range = values.range?.split('-').map(Number);
  const loop = range
    ? {
        start: Math.round(range[0] * fps),
        end: Math.min(Math.round(range[1] * fps), frameCount - 1),
      }
    : bestLoop(frames, Math.round(loopMin * fps), Math.round(loopMax * fps), hipsHeight);
  // 반복 클립은 마지막 프레임을 첫 프레임으로 바꿔 반복할 때 이음매가 없게 한다
  const segment = range
    ? frames.slice(loop.start, loop.end + 1)
    : [...frames.slice(loop.start, loop.end), frames[loop.start]];

  // 엉덩이 위치는 평균(한 번 재생하는 클립은 첫 프레임)이 앉는 클립의 엉덩이 위치에 오게 옮긴다.
  // 의자 배치를 그 클립에 맞춰 두었기 때문이다
  const anchor = range
    ? segment[0].hips.clone()
    : segment.reduce((acc, f) => acc.add(f.hips), new Vector3()).divideScalar(segment.length);
  const seat = values.seat
    ? new Vector3(...values.seat.split(',').map(Number))
    : values['seat-clip']
      ? lastHipsPosition(glb, values['seat-clip'])
      : anchor;
  const shift = seat.clone().sub(anchor);
  // 첫 프레임 높이를 기준으로 마지막 프레임이 stand-y가 되게 높이 변화를 비례해 줄인다
  const standY = range && values['stand-y'] !== undefined ? Number(values['stand-y']) : undefined;
  const lastY = segment[segment.length - 1].hips.y + shift.y;
  const heightScale = standY === undefined ? 1 : (standY - seat.y) / (lastY - seat.y);
  const placeHips = (hips) => {
    const p = hips.clone().add(shift);
    p.y = seat.y + (p.y - seat.y) * heightScale;
    return p;
  };

  const times = Float32Array.from(segment, (_, i) => i / fps);
  const quatTracks = targetBones.map((_, b) => {
    const out = new Float32Array(segment.length * 4);
    segment.forEach((f, i) => f.quats[b].toArray(out, i * 4));
    return out;
  });
  const hipsTrack = new Float32Array(segment.length * 3);
  segment.forEach((f, i) => placeHips(f.hips).toArray(hipsTrack, i * 3));

  writeAnimationGlb(
    outPath,
    values.name,
    targetBones.map((t) => t.name),
    times,
    quatTracks,
    hipsTrack,
  );

  console.log(
    [
      `원본 클립 ${clip.duration.toFixed(2)}초에서 ${(loop.start / fps).toFixed(2)}~${(loop.end / fps).toFixed(2)}초를 잘랐습니다`,
      range
        ? `(${((loop.end - loop.start) / fps).toFixed(2)}초, 한 번 재생)`
        : `(${((loop.end - loop.start) / fps).toFixed(2)}초, 이음매 자세 차이 ${loop.distance.toFixed(3)})`,
      `뼈 ${targetBones.length}개, 엉덩이 ${range ? '첫 프레임' : '평균'} 위치 ${seat
        .toArray()
        .map((v) => v.toFixed(3))
        .join(', ')}`,
      `→ ${outPath} (${(fs.statSync(outPath).size / 1024).toFixed(0)}KB)`,
    ].join('\n'),
  );
}

main();
