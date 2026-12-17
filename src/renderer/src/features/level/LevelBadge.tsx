import { useLevelStore } from '@renderer/stores/levelStore';

/**
 * 작은 창 구석의 레벨 표시. 커서 위치와 상관없이 항상 보이고 경험치 숫자는 보여 주지 않는다.
 * 임시 버튼으로 다른 레벨을 미리 봐도 레벨 시스템의 레벨을 보여 준다.
 */
function LevelBadge(): React.JSX.Element | null {
  const level = useLevelStore((s) => s.level);
  if (level === undefined) return null;
  return <div className="level-badge">Lv{level}</div>;
}

export default LevelBadge;
