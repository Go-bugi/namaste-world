import { Quaternion, Vector3, type Object3D } from 'three';

// 매 프레임 쓰는 임시 값. 새로 만들지 않고 다시 쓴다
const boneWorld = new Quaternion();
const parentWorld = new Quaternion();
const turn = new Quaternion();
const target = new Quaternion();
const axisWorld = new Vector3();

/**
 * 뼈의 로컬 축 하나가 월드 방향 dir을 향하도록 뼈를 돌린다. 애니메이션이 정한 지금 자세에서 가장 적게 돌리고,
 * weight(0~1)만큼만 섞어 상태가 바뀔 때 부드럽게 넘어가게 한다. 자식 뼈가 바뀐 자세를 따르도록 월드 행렬도 갱신한다.
 */
export function aimBone(bone: Object3D, localAxis: Vector3, dir: Vector3, weight: number): void {
  if (weight <= 0 || !bone.parent) return;
  bone.getWorldQuaternion(boneWorld);
  axisWorld.copy(localAxis).applyQuaternion(boneWorld);
  turn.setFromUnitVectors(axisWorld, dir);
  target.multiplyQuaternions(turn, boneWorld);
  bone.parent.getWorldQuaternion(parentWorld);
  target.premultiply(parentWorld.invert());
  bone.quaternion.slerp(target, weight);
  bone.updateMatrixWorld(true);
}
