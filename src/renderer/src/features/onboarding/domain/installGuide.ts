import type { AgentKind } from '@renderer/types/bindings/AgentKind';
import type { AgentEntry } from '@renderer/types/bindings/AgentEntry';
import type { AgentStatus } from '@renderer/types/bindings/AgentStatus';
import type { Detection } from '@renderer/types/bindings/Detection';
import { agentLabel, type AgentLabel } from '@renderer/shared/lib/agentLabels';

/** 앱이 도는 OS. 감지 결과의 환경 중 WSL이 아닌 것이다. */
export type HostKind = 'macos' | 'windows';

/** 설치되지 않았거나 버전을 확인할 수 없는 에이전트 하나의 설치 안내. */
export type InstallGuideItem = {
  readonly agent: AgentKind;
  readonly label: AgentLabel;
  readonly command: string;
  /** 버전 확인 실패일 때만 있는 문구 */
  readonly note?: string;
};

/** 감지 단계의 설치 안내. */
export type InstallGuide = {
  /** entries 순서. 항상 하나 이상이다 */
  readonly items: readonly InstallGuideItem[];
  /** 멈춘 WSL 배포판이 있을 때만 있는 문구 */
  readonly stoppedNote?: string;
};

/** Windows 명령은 PowerShell, 명령 프롬프트, Git Bash 어디에 붙여 넣어도 실행되는 모양이다. */
const INSTALL_COMMAND: Record<HostKind, Record<AgentKind, string>> = {
  windows: {
    claude: 'powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"',
    codex:
      'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
  },
  macos: {
    claude: 'curl -fsSL https://claude.ai/install.sh | bash',
    codex: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
};

const STOPPED_NOTE = 'WSL에 이미 설치했다면 다시 감지만 눌러 주세요.';

/** 공식 설치 스크립트를 실행하는 명령. FR-START-014 */
export function installCommand(agent: AgentKind, host: HostKind): string {
  return INSTALL_COMMAND[host][agent];
}

/**
 * 감지 결과로 설치 안내를 만든다. 설치됨인 항목이 하나라도 있으면(WSL 포함) undefined다.
 * 앱이 도는 OS에서 설치되지 않음이거나 버전 확인 실패인 에이전트만 안내하고, 없으면 undefined다. FR-START-014
 */
export function installGuide({ entries }: Detection): InstallGuide | undefined {
  if (entries.some(({ status }) => status.status === 'installed')) return undefined;
  const items = entries.flatMap(toItem);
  if (items.length === 0) return undefined;
  const hasStopped = entries.some(({ status }) => status.status === 'stopped');
  return { items, ...(hasStopped ? { stoppedNote: STOPPED_NOTE } : {}) };
}

function toItem({ agent, environment, status }: AgentEntry): readonly InstallGuideItem[] {
  if (environment.kind === 'wsl') return [];
  const unreadable = isVersionUnreadable(status);
  if (status.status !== 'notInstalled' && !unreadable) return [];
  const label = agentLabel(agent);
  return [
    {
      agent,
      label,
      command: installCommand(agent, environment.kind),
      ...(unreadable ? { note: unreadableNote(label) } : {}),
    },
  ];
}

function isVersionUnreadable(status: AgentStatus): boolean {
  return status.status === 'failed' && status.reason.kind === 'versionUnreadable';
}

function unreadableNote(label: AgentLabel): string {
  return `설치된 ${label}의 버전을 확인할 수 없습니다. 최신 버전으로 업데이트하거나, 제거한 뒤 다시 설치해 주세요.`;
}
