import { Component, Suspense, type ReactNode } from 'react';

type PreviewSlotProps = {
  /** 미리보기에 그릴 레벨. 받기 전에는 undefined다. */
  readonly level: number | undefined;
  readonly children?: ReactNode;
};

type BoundaryState = { readonly failed: boolean };

/** 미리보기에서 난 오류를 막아 창의 나머지를 지킨다. 오류가 나면 비워 두고, 레벨이 바뀌면 다시 그려 본다. */
class PreviewBoundary extends Component<PreviewSlotProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidUpdate(prev: PreviewSlotProps): void {
    if (this.state.failed && prev.level !== this.props.level) this.setState({ failed: false });
  }

  override componentDidCatch(error: unknown): void {
    console.error('방 미리보기 표시 실패', error);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** 방 미리보기 자리. 불러오는 중이거나 그리지 못하면 같은 크기로 비워 둔다. 레벨은 글자로 따로 보이므로 화면 읽기 프로그램에서 뺀다. */
function PreviewSlot({ level, children }: PreviewSlotProps): React.JSX.Element {
  return (
    <div className="status-room" aria-hidden="true">
      <PreviewBoundary level={level}>
        <Suspense fallback={null}>{children}</Suspense>
      </PreviewBoundary>
    </div>
  );
}

export default PreviewSlot;
