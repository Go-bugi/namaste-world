/// 배포판 안에서 `sh -c`로 돌릴 스크립트. `getent passwd`로 찾은 로그인 셸이 bash/zsh면 `-ilc`, 그 밖이거나 못 찾으면
/// `/bin/sh -lc`로 `inner`를 실행한다(FR-AGENT-013). `inner`는 stdout과 stderr에 `fence_marker`를 한 줄 찍은 뒤 실제 명령을 exec한다.
pub fn login_shell_script(inner: &str, fence_marker: &str) -> String {
    let fenced =
        format!("printf '%s\\n' '{fence_marker}'; printf '%s\\n' '{fence_marker}' >&2; {inner}");
    let quoted = shell_quote(&fenced);
    [
        "s=$(getent passwd \"$(id -un)\" 2>/dev/null | cut -d: -f7)",
        "case \"$s\" in */bash|*/zsh) [ -x \"$s\" ] || s='';; *) s='';; esac",
        &format!(
            "if [ -n \"$s\" ]; then exec \"$s\" -ilc {quoted}; else exec /bin/sh -lc {quoted}; fi"
        ),
    ]
    .join("; ")
}

/// `sh`의 작은따옴표 문자열. 안의 작은따옴표는 `'\''`로 바꾼다.
pub fn shell_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// 경계 마커 줄 뒤의 출력. 마커가 없으면 None(셸이 명령까지 가지 못함).
pub fn after_fence<'a>(output: &'a str, fence_marker: &str) -> Option<&'a str> {
    let line = format!("{fence_marker}\n");
    output
        .find(&line)
        .map(|index| &output[index + line.len()..])
}

/// 배포판 안에서 확인한 설정 파일. `path`는 심볼릭 링크를 모두 따라간 실제 경로다.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigPath {
    /// 파일이 있다. `mode`는 `chmod`에 그대로 넘길 8진수 권한이다.
    Existing { path: String, mode: String },
    /// 파일이 없어 새로 만들 수 있다.
    New { path: String },
}

/// 첫 번째 인자로 받은 경로를 확인해 `parse_config_path`가 읽을 두 줄을 찍는 `sh` 스크립트.
/// 끊긴 링크는 링크가 가리키는 곳을 새 파일로 본다. 링크를 따라갈 수 없으면(순환 등) 실패로 끝난다.
pub const CONFIG_PATH_SCRIPT: &str = r#"if [ -e "$1" ]; then p=$(readlink -f "$1") && m=$(stat -c %a "$p") && printf 'file %s\n%s\n' "$m" "$p"; elif p=$(readlink -f "$1"); then printf 'new\n%s\n' "$p"; elif [ -L "$1" ]; then exit 1; else printf 'new\n%s\n' "$1"; fi"#;

/// `CONFIG_PATH_SCRIPT`의 출력을 읽는다. 정해진 모양이 아니면 None이다.
/// 확인하지 못한 파일을 없는 파일로 보면 사용자 설정을 덮어쓰므로 None을 `New`로 바꾸지 않는다.
pub fn parse_config_path(stdout: &str) -> Option<ConfigPath> {
    let mut lines = stdout.lines();
    let state = lines.next()?;
    let path = lines
        .next()
        .filter(|path| path.starts_with('/'))?
        .to_owned();
    if state == "new" {
        return Some(ConfigPath::New { path });
    }
    let mode = state
        .strip_prefix("file ")
        .filter(|mode| !mode.is_empty() && mode.bytes().all(|b| matches!(b, b'0'..=b'7')))?
        .to_owned();
    Some(ConfigPath::Existing { path, mode })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    const FENCE: &str = "__NW_FENCE__";

    #[test]
    fn fr_agent_013_after_fence_drops_shell_config_output() {
        let output = format!("Welcome to Ubuntu\nnvm loaded\n{FENCE}\n{{\"ok\":true}}\n");

        assert_eq!(after_fence(&output, FENCE), Some("{\"ok\":true}\n"));
    }

    #[test]
    fn fr_agent_013_after_fence_without_shell_output_before_it() {
        let output = format!("{FENCE}\ncodex-cli 0.50.0\n");

        assert_eq!(after_fence(&output, FENCE), Some("codex-cli 0.50.0\n"));
    }

    #[test]
    fn fr_agent_013_after_fence_without_marker_is_none() {
        assert_eq!(
            after_fence("bash: claude: command not found\n", FENCE),
            None
        );
        assert_eq!(after_fence("", FENCE), None);
    }

    proptest! {
        #[test]
        fn fr_agent_013_after_fence_returns_exactly_the_command_output(
            noise in prop::collection::vec("[a-z {}\":=]{0,12}", 0..4),
            body in "[a-z {}\":=\n]{0,40}",
        ) {
            let before: String = noise.iter().map(|line| format!("{line}\n")).collect();
            let output = format!("{before}{FENCE}\n{body}");

            prop_assert_eq!(after_fence(&output, FENCE), Some(body.as_str()));
        }

        #[test]
        fn fr_agent_013_after_fence_is_none_when_shell_never_reached_command(
            output in "[a-z {}\":=\n]{0,60}",
        ) {
            prop_assert_eq!(after_fence(&output, FENCE), None);
        }
    }

    // login_shell_script

    #[test]
    fn fr_agent_013_script_looks_up_login_shell_with_getent_passwd() {
        let script = login_shell_script("codex --version", FENCE);

        assert!(script.contains("getent passwd"), "{script}");
    }

    #[test]
    fn fr_agent_013_script_runs_bash_or_zsh_as_interactive_login_shell() {
        let script = login_shell_script("codex --version", FENCE);

        assert!(script.contains("-ilc"), "{script}");
    }

    #[test]
    fn fr_agent_013_scenario_3_script_falls_back_to_sh_login_shell() {
        let script = login_shell_script("codex --version", FENCE);

        assert!(script.contains("/bin/sh -lc"), "{script}");
    }

    /// 스크립트를 `/bin/sh -c`로 실제 실행한다. macOS에는 `getent`가 없어 `/bin/sh -lc` 경로를 탄다.
    #[cfg(unix)]
    fn run_script(inner: &str) -> std::process::Output {
        std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(login_shell_script(inner, FENCE))
            .stdin(std::process::Stdio::null())
            .output()
            .expect("/bin/sh를 실행하지 못함")
    }

    #[cfg(unix)]
    #[test]
    fn fr_agent_013_scenario_3_fallback_prints_fence_then_runs_command() {
        let output = run_script("printf '%s\\n' codex-cli");

        assert!(output.status.success(), "{output:?}");
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert_eq!(after_fence(&stdout, FENCE), Some("codex-cli\n"), "{stdout}");
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(after_fence(&stderr, FENCE).is_some(), "{stderr}");
    }

    #[cfg(unix)]
    #[test]
    fn fr_agent_013_scenario_3_fallback_keeps_single_quotes_in_command() {
        let output = run_script("printf '%s|%s\\n' 'a b' 'it'\"'\"'s'");

        assert!(output.status.success(), "{output:?}");
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert_eq!(after_fence(&stdout, FENCE), Some("a b|it's\n"), "{stdout}");
    }

    // CONFIG_PATH_SCRIPT, parse_config_path

    #[test]
    fn fr_hook_004_linked_config_is_existing_file_at_link_target() {
        assert_eq!(
            parse_config_path("file 600\n/home/u/dotfiles/settings.json\n"),
            Some(ConfigPath::Existing {
                path: "/home/u/dotfiles/settings.json".to_owned(),
                mode: "600".to_owned(),
            })
        );
    }

    #[test]
    fn fr_hook_006_missing_config_is_new_file() {
        assert_eq!(
            parse_config_path("new\n/home/u/.claude/settings.json\n"),
            Some(ConfigPath::New {
                path: "/home/u/.claude/settings.json".to_owned(),
            })
        );
    }

    #[test]
    fn fr_hook_004_unreadable_check_is_not_a_new_file() {
        for output in [
            "",
            "new\n",
            "new\nrelative\n",
            "file\n/home/u/a\n",
            "file rw-\n/home/u/a\n",
            "file 600\n",
            "sh: 1: stat: not found\n",
        ] {
            assert_eq!(parse_config_path(output), None, "{output:?}");
        }
    }

    /// 스크립트를 실제 링크에 돌린다. macOS의 `stat`에는 `-c`가 없어 Linux에서만 확인한다.
    #[cfg(unix)]
    #[test]
    fn fr_hook_004_script_follows_symlinks() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        use std::process::Command;

        let has_gnu_stat = Command::new("stat")
            .args(["-c", "%a", "/"])
            .output()
            .is_ok_and(|output| output.status.success());
        if !has_gnu_stat {
            return;
        }
        let root = std::env::temp_dir().join(format!("namaste-link-test-{}", std::process::id()));
        std::fs::create_dir_all(root.join("dotfiles")).unwrap();
        let root = root.canonicalize().unwrap();
        let real = root.join("dotfiles/set tings.json");
        std::fs::write(&real, "{}").unwrap();
        std::fs::set_permissions(&real, std::fs::Permissions::from_mode(0o600)).unwrap();
        symlink(&real, root.join("absolute")).unwrap();
        symlink("dotfiles/set tings.json", root.join("relative")).unwrap();
        symlink("dotfiles", root.join("folder")).unwrap();
        symlink("dotfiles/later.json", root.join("dangling")).unwrap();
        symlink("loop", root.join("loop")).unwrap();
        let check = |name: &str| {
            let output = Command::new("sh")
                .args(["-c", CONFIG_PATH_SCRIPT, "sh"])
                .arg(root.join(name))
                .output()
                .unwrap();
            output
                .status
                .success()
                .then(|| parse_config_path(&String::from_utf8_lossy(&output.stdout)))
                .flatten()
        };
        let text = |path: std::path::PathBuf| path.to_string_lossy().into_owned();
        let existing = Some(ConfigPath::Existing {
            path: text(real),
            mode: "600".to_owned(),
        });
        let new = |name: &str| {
            Some(ConfigPath::New {
                path: text(root.join(name)),
            })
        };

        for name in ["absolute", "relative", "folder/set tings.json"] {
            assert_eq!(check(name), existing, "{name}");
        }
        assert_eq!(check("dangling"), new("dotfiles/later.json"));
        assert_eq!(check("none.json"), new("none.json"));
        assert_eq!(check("no/such/dir.json"), new("no/such/dir.json"));
        assert_eq!(check("loop"), None);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
