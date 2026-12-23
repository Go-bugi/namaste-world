import { fc, test } from '@fast-check/vitest';
import type { AgentEntry } from '@renderer/types/bindings/AgentEntry';
import type { AgentKind } from '@renderer/types/bindings/AgentKind';
import type { AgentStatus } from '@renderer/types/bindings/AgentStatus';
import type { Detection } from '@renderer/types/bindings/Detection';
import type { Environment } from '@renderer/types/bindings/Environment';
import { describe, expect, it } from 'vitest';
import { panelReducer } from './detectionView';
import { installCommand, installGuide, type HostKind } from './installGuide';

const macos: Environment = { kind: 'macos' };
const windows: Environment = { kind: 'windows' };
const ubuntu: Environment = { kind: 'wsl', distro: 'Ubuntu' };
const debian: Environment = { kind: 'wsl', distro: 'Debian' };

const installed: AgentStatus = {
  status: 'installed',
  path: '/bin/x',
  version: '1.0.0',
  source: 'terminal',
};
const notInstalled: AgentStatus = { status: 'notInstalled' };
const stopped: AgentStatus = { status: 'stopped' };
const timeout: AgentStatus = { status: 'failed', reason: { kind: 'timeout' } };
const versionUnreadable: AgentStatus = {
  status: 'failed',
  reason: { kind: 'versionUnreadable' },
};
const environmentError: AgentStatus = {
  status: 'failed',
  reason: { kind: 'environmentError', message: '실패' },
};

const CLAUDE_WINDOWS =
  'powershell -ExecutionPolicy ByPass -c "irm https://claude.ai/install.ps1 | iex"';
const CODEX_WINDOWS =
  'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"';
const CLAUDE_MACOS = 'curl -fsSL https://claude.ai/install.sh | bash';
const CODEX_MACOS = 'curl -fsSL https://chatgpt.com/codex/install.sh | sh';

const STOPPED_NOTE = 'WSL에 이미 설치했다면 다시 감지만 눌러 주세요.';

/** 한 환경의 Claude Code, Codex 두 줄 */
const pair = (environment: Environment, claude: AgentStatus, codex: AgentStatus): AgentEntry[] => [
  { agent: 'claude', environment, status: claude },
  { agent: 'codex', environment, status: codex },
];

const detection = (...pairs: AgentEntry[][]): Detection => ({ entries: pairs.flat() });

const windowsItems = [
  { agent: 'claude', label: 'Claude Code', command: CLAUDE_WINDOWS },
  { agent: 'codex', label: 'Codex', command: CODEX_WINDOWS },
];

describe('installCommand', () => {
  it.each<[AgentKind, HostKind, string]>([
    ['claude', 'windows', CLAUDE_WINDOWS],
    ['codex', 'windows', CODEX_WINDOWS],
    ['claude', 'macos', CLAUDE_MACOS],
    ['codex', 'macos', CODEX_MACOS],
  ])('FR-START-014 시나리오 1, 2: %s의 %s 설치 명령', (agent, host, command) => {
    expect(installCommand(agent, host)).toBe(command);
  });
});

describe('installGuide', () => {
  it('FR-START-014 시나리오 1: Windows에 아무것도 없으면 두 에이전트의 Windows 설치 명령을 안내한다', () => {
    expect(installGuide(detection(pair(windows, notInstalled, notInstalled)))).toEqual({
      items: windowsItems,
    });
  });

  it('FR-START-014 시나리오 2: macOS에 아무것도 없으면 두 에이전트의 macOS 설치 명령을 안내한다', () => {
    expect(installGuide(detection(pair(macos, notInstalled, notInstalled)))).toEqual({
      items: [
        { agent: 'claude', label: 'Claude Code', command: CLAUDE_MACOS },
        { agent: 'codex', label: 'Codex', command: CODEX_MACOS },
      ],
    });
  });

  it('FR-START-014 시나리오 4: Codex가 설치됨이면 Claude Code가 없어도 안내가 없다', () => {
    expect(installGuide(detection(pair(windows, notInstalled, installed)))).toBeUndefined();
  });

  it('FR-START-014 시나리오 5: WSL에만 설치되어 있어도 안내가 없다', () => {
    expect(
      installGuide(
        detection(pair(windows, notInstalled, notInstalled), pair(ubuntu, notInstalled, installed)),
      ),
    ).toBeUndefined();
  });

  it('FR-START-014 시나리오 6: 버전 확인 실패인 에이전트에는 업데이트하거나 다시 설치하라는 문구가 붙는다', () => {
    expect(installGuide(detection(pair(windows, versionUnreadable, notInstalled)))).toEqual({
      items: [
        {
          agent: 'claude',
          label: 'Claude Code',
          command: CLAUDE_WINDOWS,
          note: '설치된 Claude Code의 버전을 확인할 수 없습니다. 최신 버전으로 업데이트하거나, 제거한 뒤 다시 설치해 주세요.',
        },
        { agent: 'codex', label: 'Codex', command: CODEX_WINDOWS },
      ],
    });
  });

  it('FR-START-014 시나리오 7: 두 에이전트가 모두 시간 초과면 안내가 없다', () => {
    expect(installGuide(detection(pair(windows, timeout, timeout)))).toBeUndefined();
  });

  it('FR-START-014: 시간 초과인 에이전트는 빼고 설치되지 않은 에이전트만 안내한다', () => {
    expect(installGuide(detection(pair(windows, timeout, notInstalled)))?.items).toEqual([
      { agent: 'codex', label: 'Codex', command: CODEX_WINDOWS },
    ]);
  });

  it('FR-START-014 시나리오 8: 멈춘 WSL 배포판이 있으면 다시 감지만 누르면 된다는 문구가 함께 나온다', () => {
    expect(
      installGuide(
        detection(pair(windows, notInstalled, notInstalled), pair(ubuntu, stopped, stopped)),
      ),
    ).toEqual({ items: windowsItems, stoppedNote: STOPPED_NOTE });
  });

  it('FR-START-014 시나리오 9: WSL에도 없으면 Windows용 설치 명령만 에이전트마다 하나씩 나온다', () => {
    expect(
      installGuide(
        detection(
          pair(windows, notInstalled, notInstalled),
          pair(ubuntu, notInstalled, notInstalled),
        ),
      ),
    ).toEqual({ items: windowsItems });
  });

  it('FR-START-014 시나리오 10: 다시 감지 중에는 이전 결과의 안내가 그대로 나온다', () => {
    const result = detection(pair(windows, notInstalled, notInstalled));
    const detecting = panelReducer({ result, detecting: false }, { type: 'redetectStarted' });

    expect(detecting.result && installGuide(detecting.result)).toEqual({ items: windowsItems });
  });

  it('FR-START-014 시나리오 12: 설치한 뒤 다시 감지해 설치됨이 되면 안내가 사라진다', () => {
    const before = detection(pair(windows, notInstalled, notInstalled));
    const after = detection(pair(windows, installed, notInstalled));

    expect(installGuide(before)).toBeDefined();
    expect(installGuide(after)).toBeUndefined();
  });

  const missingArb = fc.constantFrom(notInstalled, versionUnreadable, timeout, environmentError);
  const wslMissingArb = fc.oneof(missingArb, fc.constant(stopped));
  const hostArb = fc.constantFrom<HostKind>('macos', 'windows');
  const wslPairsArb = fc
    .tuple(fc.subarray([ubuntu, debian]), wslMissingArb, wslMissingArb)
    .map(([distros, claude, codex]) => distros.map((distro) => pair(distro, claude, codex)));

  test.prop([hostArb, missingArb, missingArb, wslPairsArb])(
    'FR-START-014: 설치됨이 없으면 앱이 도는 OS에서 설치되지 않음이거나 버전 확인 실패인 에이전트만 안내한다',
    (host, claude, codex, wslPairs) => {
      const hostPair = pair({ kind: host }, claude, codex);
      const guide = installGuide(detection(hostPair, ...wslPairs));
      const expected = hostPair
        .filter((e) => e.status === notInstalled || e.status === versionUnreadable)
        .map((e) => [e.agent, installCommand(e.agent, host), e.status === versionUnreadable]);

      expect(
        guide?.items.map((item) => [item.agent, item.command, item.note !== undefined]) ?? [],
      ).toEqual(expected);
      expect(guide === undefined).toBe(expected.length === 0);
    },
  );

  test.prop([hostArb, missingArb, wslPairsArb, fc.constantFrom<AgentKind>('claude', 'codex')])(
    'FR-START-014: 설치됨인 항목이 하나라도 있으면 나머지와 상관없이 안내가 없다',
    (host, other, wslPairs, agent) => {
      const hostPair =
        agent === 'claude'
          ? pair({ kind: host }, installed, other)
          : pair({ kind: host }, other, installed);

      expect(installGuide(detection(hostPair, ...wslPairs))).toBeUndefined();
    },
  );
});
