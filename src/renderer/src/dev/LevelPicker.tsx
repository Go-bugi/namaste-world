import { LEVELS } from '@renderer/shared/lib/level';
import { useLevelStore } from '@renderer/stores/levelStore';

/**
 * 레벨별 책상을 확인하는 개발용 임시 버튼. 숫자를 누르면 그 레벨의 책상을 미리 보고, `실제`를 누르면 레벨 시스템의 레벨로 돌아간다.
 * 미리 보기는 레벨 시스템의 경험치나 레벨을 바꾸지 않는다.
 */
function LevelPicker(): React.JSX.Element {
  const preview = useLevelStore((s) => s.preview);
  const setPreview = useLevelStore((s) => s.setPreview);
  return (
    // 버튼을 누를 때 창 끌기가 시작되지 않게 막는다
    <div className="level-picker" onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="level-picker-button is-wide"
        aria-pressed={preview === undefined}
        onClick={() => setPreview(undefined)}
        title="레벨 시스템의 레벨로 돌아가기"
      >
        실제
      </button>
      {LEVELS.map((l) => (
        <button
          key={l}
          type="button"
          className="level-picker-button"
          aria-pressed={l === preview}
          onClick={() => setPreview(l)}
          title={`레벨 ${l} 책상 미리 보기`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

export default LevelPicker;
