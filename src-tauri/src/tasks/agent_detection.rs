use crate::agent::detect::{detect, DETECTION_LIMIT};
use crate::agent::domain::model::{Detection, Trigger};
use crate::platform::{self, AgentHost};
use crate::shell::env::remaining_limit;
use crate::shell::model::{ShellEnv, ShellKind};
use crate::state::{AgentDetection, ShellEnvState};
use tauri::Manager;
use tokio::time::Instant;

/// 고른 셸(macOS는 로그인 셸)의 환경을 읽고 그 환경으로 이 OS의 환경을 감지한다.
/// 셸 환경을 읽는 데 쓴 시간을 상한에서 빼서 전체가 상한 안에 끝난다(SC-AGENT-001, SC-AGENT-003).
/// 셸 환경을 읽지 못하면 앱 환경으로 감지하고 그 이유를 결과에 담는다(FR-AGENT-016, FR-AGENT-018).
pub async fn run(trigger: Trigger, shell: ShellKind) -> (Detection, ShellEnv) {
    let started = Instant::now();
    let (env, failure) = platform::read_shell_env(shell).await;
    let limit = remaining_limit(DETECTION_LIMIT, started.elapsed());
    let host = AgentHost::new(env.clone());
    let detection = detect(&host, trigger, limit).await;
    (
        Detection {
            shell_env_failure: failure,
            ..detection
        },
        env,
    )
}

/// 감지하고, 읽은 셸 환경과 감지 결과를 보관한다. 모델 조회와 로그인 확인, 훅 설치는 이 환경을 다시 쓴다(FR-AGENT-015).
pub async fn run_and_store(
    app: &tauri::AppHandle,
    trigger: Trigger,
    shell: ShellKind,
) -> Detection {
    let _guard = DETECT_LOCK.lock().await;
    detect_and_store(app, trigger, shell).await
}

/// `run_if_shell_changed`의 결과.
pub struct ShellDetection {
    pub detection: Detection,
    /// 마지막 감지와 다른 셸로 다시 감지했다. 첫 감지이거나 보관한 결과를 그대로 줬으면 false다.
    pub redetected: bool,
}

/// 마지막 감지와 셸이 같으면 보관한 결과를 주고, 다르거나 아직 감지하지 않았으면 새로 감지한다(FR-START-013).
/// 앞선 감지가 끝나기를 기다린 뒤 셸을 비교하므로, 감지 중에 불러도 같은 셸로 두 번 감지하지 않는다.
pub async fn run_if_shell_changed(
    app: &tauri::AppHandle,
    trigger: Trigger,
    shell: ShellKind,
) -> ShellDetection {
    let _guard = DETECT_LOCK.lock().await;
    let last = app.state::<ShellEnvState>().shell();
    if last == Some(shell) {
        if let Some(detection) = app.state::<AgentDetection>().latest().await {
            return ShellDetection {
                detection,
                redetected: false,
            };
        }
    }
    ShellDetection {
        detection: detect_and_store(app, trigger, shell).await,
        redetected: last.is_some(),
    }
}

/// 감지하고 셸 환경과 결과를 보관한다. `DETECT_LOCK`을 잡은 쪽만 부른다.
async fn detect_and_store(app: &tauri::AppHandle, trigger: Trigger, shell: ShellKind) -> Detection {
    let (detection, env) = run(trigger, shell).await;
    app.state::<ShellEnvState>().set(shell, env);
    app.state::<AgentDetection>().publish(detection.clone());
    detection
}

/// 감지끼리 겹쳐 서로 다른 셸의 환경과 결과가 섞여 보관되지 않게 한 번에 하나만 돌린다.
static DETECT_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
