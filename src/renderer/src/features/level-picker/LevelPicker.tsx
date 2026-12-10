import { LEVELS } from '@renderer/shared/lib/level';
import { useLevelStore } from '@renderer/stores/levelStore';

/** 레벨을 고르는 임시 버튼. 레벨 시스템이 생기면 지운다. */
function LevelPicker(): React.JSX.Element {
  const level = useLevelStore((s) => s.level);
  const setLevel = useLevelStore((s) => s.setLevel);
  return (
    // 버튼을 누를 때 창 끌기가 시작되지 않게 막는다
    <div className="level-picker" onPointerDown={(e) => e.stopPropagation()}>
      {LEVELS.map((l) => (
        <button
          key={l}
          type="button"
          className="level-picker-button"
          aria-pressed={l === level}
          onClick={() => setLevel(l)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export default LevelPicker;
