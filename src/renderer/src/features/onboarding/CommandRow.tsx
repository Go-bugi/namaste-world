import { useState } from 'react';

type Props = {
  readonly command: string;
};

/** 터미널에서 실행할 명령 한 줄과 복사 버튼. 앱이 명령을 대신 실행하지는 않는다. */
function CommandRow({ command }: Props): React.JSX.Element {
  const [copied, setCopied] = useState(false);

  const copy = (): void => {
    // 클릭 핸들러 안에서 불러야 웹뷰가 클립보드 쓰기를 허용한다. 거부되면 명령 글자를 직접 선택해 복사한다
    void navigator.clipboard.writeText(command).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };

  return (
    <div className="onboarding-command">
      <code>{command}</code>
      <button type="button" className="onboarding-text-button" onClick={copy}>
        {copied ? '복사함' : '복사'}
      </button>
    </div>
  );
}

export default CommandRow;
