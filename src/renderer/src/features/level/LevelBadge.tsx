import { useLevel } from './useLevel';

/** 작은 창 구석의 레벨 표시. 커서 위치와 상관없이 항상 보이고 경험치 숫자는 보여 주지 않는다. */
function LevelBadge(): React.JSX.Element | null {
  const level = useLevel();
  if (level === undefined) return null;
  return <div className="level-badge">Lv{level}</div>;
}

export default LevelBadge;
