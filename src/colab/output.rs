//! Interpret CLI output without changing panel state or starting another command.

use std::sync::LazyLock;

use regex::Regex;

static ANSI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07").unwrap());
static HTTPS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"https://[^\s"'<>]+"#).unwrap());

pub fn strip_ansi(s: &str) -> String {
    ANSI_RE.replace_all(s, "").replace('\r', "")
}

pub fn first_https_url(s: &str) -> Option<String> {
    HTTPS_RE.find(s).map(|m| m.as_str().trim_end_matches(['.', ',', ')']).to_string())
}

#[derive(Debug, Default, Clone)]
pub struct CliOutput {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub cancelled: bool,
    /// A failed command tells us about the CLI's records, not the server's assignments.
    pub missing_record: Option<MissingRecord>,
}

impl CliOutput {
    pub(super) fn completed(args: &[String], code: Option<i32>, stdout: String, stderr: String) -> Self {
        let mut out = Self { code, stdout, stderr, ..Self::default() };
        if !out.ok() {
            out.missing_record = session_arg(args).and_then(|name| MissingRecord::from_failure(name, &out.combined()));
        }
        out
    }

    pub fn ok(&self) -> bool {
        self.code == Some(0) && !self.timed_out && !self.cancelled
    }

    pub fn combined(&self) -> String {
        let mut s = self.stdout.trim_end().to_string();
        if !self.stderr.trim().is_empty() {
            if !s.is_empty() {
                s.push('\n');
            }
            s.push_str(self.stderr.trim_end());
        }
        s
    }

    /// One-line description of a failure, for logs.
    pub fn summary(&self) -> String {
        if self.timed_out {
            return "命令超时".into();
        }
        if self.cancelled {
            return "已中断".into();
        }
        let pick = |s: &str| {
            s.lines()
                .map(str::trim)
                .rfind(|l| !l.is_empty())
                .map(str::to_string)
        };
        let line = pick(&self.stderr)
            .or_else(|| pick(&self.stdout))
            .unwrap_or_else(|| format!("退出码 {:?}，无输出", self.code));
        truncate(&line, 300)
    }

    /// The CLI maps an assignment HTTP 412 to this message, without a more specific reason.
    pub fn allocation_refused(&self) -> bool {
        self.combined().contains("Allocation refused (precondition failed)")
    }

    /// Heuristics for "not logged in / credentials invalid".
    pub fn auth_required(&self) -> bool {
        let t = self.combined().to_lowercase();
        [
            "accounts.google.com/o/oauth2",
            "authorization code",
            "application-default login",
            "defaultcredentialserror",
            "invalid_grant",
            "eoferror",
            "reauthentication",
        ]
        .iter()
        .any(|p| t.contains(p))
    }
}

pub fn truncate(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        let mut out: String = s.chars().take(max_chars).collect();
        out.push('…');
        out
    }
}

/// The session a command is for: what follows `-s`.
fn session_arg(args: &[String]) -> Option<&str> {
    let at = args.iter().position(|a| a == "-s")?;
    args.get(at + 1).map(String::as_str)
}

/// A local record disappeared, possibly while the machine was still starting.
/// Only a separate check of the assignment can establish that a machine is gone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MissingRecord(pub String);

impl MissingRecord {
    pub fn from_failure(name: &str, output: &str) -> Option<Self> {
        (output.contains(&format!("Session '{name}' appears to be lost"))
            || output.contains(&format!("Session '{name}' not found")))
            .then(|| Self(name.to_string()))
    }
}

/// The endpoint of a machine (`gpu-l4-s-…`) in its session link: the name Colab's server has for
/// it, whatever the CLI's records say.
pub fn endpoint_of(url: &str) -> Option<&str> {
    let rest = &url[url.rfind("/tun/m/")? + "/tun/m/".len()..];
    let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')).unwrap_or(rest.len());
    if end == 0 {
        None
    } else {
        Some(&rest[..end])
    }
}

/// The sessions `colab sessions` lists as (name, endpoint); the name is `?` for a machine on
/// Colab's list that the CLI has no record of. A line is `[name] endpoint | Hardware: … | …`.
pub fn listed_sessions(output: &str) -> Vec<(String, String)> {
    output
        .lines()
        .filter_map(|line| {
            let (name, rest) = line.trim().strip_prefix('[')?.split_once("] ")?;
            // the CLI's other lines start with [colab] and go on with a sentence
            let (endpoint, _) = rest.split_once(" | ")?;
            let endpoint = endpoint.trim();
            (!endpoint.is_empty() && !endpoint.contains(char::is_whitespace)).then(|| (name.to_string(), endpoint.to_string()))
        })
        .collect()
}

/// Whether Colab still has a machine, as `colab sessions` tells.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Presence {
    /// On Colab's list under its session name: the CLI knows it.
    Held,
    /// On Colab's list under no name: the machine is there, the CLI dropped its record of it.
    Orphan,
    /// Not on Colab's list.
    Gone,
    /// The list could not be had.
    Unknown,
}

/// Whether `word` stands in `text` by itself, not as a part of a longer name (`l4-1214-1925` is
/// not in `l4-1214-1925-2`).
fn has_word(text: &str, word: &str) -> bool {
    let part = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    !word.is_empty()
        && text.match_indices(word).any(|(at, _)| {
            !text[..at].chars().next_back().is_some_and(part) && !text[at + word.len()..].chars().next().is_some_and(part)
        })
}

/// Where a machine is in the output of `colab sessions`: by its session name, or else by its
/// `endpoint` when that is known.
pub fn presence_in(output: &str, name: &str, endpoint: Option<&str>) -> Presence {
    let listed = listed_sessions(output);
    let (by_name, by_endpoint) = if listed.is_empty() {
        // no line of the known form (none at all when the account holds no machine): go by the
        // text, so that a CLI that words its list differently does not make every machine look gone
        (has_word(output, name), endpoint.is_some_and(|e| has_word(output, e)))
    } else {
        (listed.iter().any(|(n, _)| n == name), endpoint.is_some_and(|e| listed.iter().any(|(_, ep)| ep == e)))
    };
    if by_name {
        Presence::Held
    } else if by_endpoint {
        Presence::Orphan
    } else if !listed.is_empty() || output.contains("No active sessions found on server") {
        Presence::Gone
    } else {
        // An empty or unfamiliar response is not evidence of a lost assignment.
        Presence::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `colab sessions` of an account with one machine the CLI knows and one it has no record of.
    const LIST: &str = "[l4-1214-1925] gpu-l4-s-xyz1a0-1a2b3c4d5e6f7 | Hardware: L4 | Shape: Standard | Variant: GPU\n\
        [?] gpu-t4-s-xyz1b1-7f6e5d4c3b2a1 | Hardware: T4 | Shape: Standard | Variant: GPU\n";

    #[test]
    fn the_cli_says_when_it_has_no_record_of_a_session() {
        let name = "l4-1214-1925";
        let args = ["exec".into(), "-s".into(), name.into()];
        let lost = format!("[colab] Session '{name}' appears to be lost (404/401). Cleaning up.");
        let missing = format!("[colab] Session '{name}' not found.\n");
        let expected = Some(MissingRecord(name.to_string()));
        assert_eq!(CliOutput::completed(&args, Some(1), lost.clone(), String::new()).missing_record, expected);
        assert_eq!(CliOutput::completed(&args, Some(1), String::new(), missing.clone()).missing_record, expected);
        assert_eq!(MissingRecord::from_failure(name, &lost), expected);
        assert_eq!(CliOutput::completed(&args, Some(0), lost, String::new()).missing_record, None);
        assert_eq!(CliOutput::completed(&[], Some(1), missing, String::new()).missing_record, None);
        assert_eq!(MissingRecord::from_failure(name, "[colab] Session 'l4-1214-1925-2' not found."), None);
        assert_eq!(MissingRecord::from_failure(name, "TimeoutError: no reply from the kernel"), None);
        assert_eq!(MissingRecord::from_failure(name, ""), None);
    }

    #[test]
    fn a_command_is_for_the_session_after_its_s() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(session_arg(&args(&["exec", "-s", "l4-1214-1925", "--timeout", "60"])), Some("l4-1214-1925"));
        assert_eq!(session_arg(&args(&["sessions"])), None);
        assert_eq!(session_arg(&args(&["stop", "-s"])), None);
    }

    #[test]
    fn the_link_of_a_session_names_its_machine() {
        // what `colab url` prints
        let link = "https://colab.research.google.com/notebooks/empty.ipynb?dbu=%2Ftun%2Fm%2Fgpu-l4-s-xyz1a0-1a2b3c4d5e6f7\
            #datalabBackendUrl=https://colab.research.google.com/tun/m/gpu-l4-s-xyz1a0-1a2b3c4d5e6f7";
        assert_eq!(first_https_url(link).as_deref().and_then(endpoint_of), Some("gpu-l4-s-xyz1a0-1a2b3c4d5e6f7"));
        assert_eq!(endpoint_of("https://colab.research.google.com/tun/m/gpu-t4-s-xyz1b1-7f6e5d4c3b2a1/?x=1"), Some("gpu-t4-s-xyz1b1-7f6e5d4c3b2a1"));
        // a link without one (the data folder of an older test), and an empty one
        assert_eq!(endpoint_of("https://colab.research.google.com/fake/grab-1765500000"), None);
        assert_eq!(endpoint_of("https://colab.research.google.com/tun/m/"), None);
    }

    #[test]
    fn the_session_list_is_read_line_by_line() {
        let listed = listed_sessions(LIST);
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0], ("l4-1214-1925".to_string(), "gpu-l4-s-xyz1a0-1a2b3c4d5e6f7".to_string()));
        assert_eq!(listed[1], ("?".to_string(), "gpu-t4-s-xyz1b1-7f6e5d4c3b2a1".to_string()));
        // the CLI's other lines are no sessions
        assert!(listed_sessions("[colab] No active sessions found on server.\n").is_empty());
        assert!(listed_sessions("[colab] A new version is available | run colab update\n").is_empty());
        assert!(listed_sessions("").is_empty());
    }

    #[test]
    fn the_session_list_tells_a_held_an_orphaned_and_a_gone_machine_apart() {
        let l4 = Some("gpu-l4-s-xyz1a0-1a2b3c4d5e6f7");
        let t4 = Some("gpu-t4-s-xyz1b1-7f6e5d4c3b2a1");
        assert_eq!(presence_in(LIST, "l4-1214-1925", l4), Presence::Held);
        assert_eq!(presence_in(LIST, "l4-1214-1925", None), Presence::Held);
        // on the list under no name: the CLI dropped its record, the machine is there
        assert_eq!(presence_in(LIST, "t4-1213-0802", t4), Presence::Orphan);
        // without the endpoint nothing says that this is the machine
        assert_eq!(presence_in(LIST, "t4-1213-0802", None), Presence::Gone);
        // a longer name is another session, a longer endpoint another machine
        assert_eq!(presence_in(LIST, "l4-1214-192", None), Presence::Gone);
        assert_eq!(presence_in(LIST, "l4-1214-1925-2", Some("gpu-l4-s-xyz1a0-1a2b3c4d5e6f")), Presence::Gone);
        // no machine at all
        assert_eq!(presence_in("[colab] No active sessions found on server.\n", "l4-1214-1925", l4), Presence::Gone);
        assert_eq!(presence_in("", "l4-1214-1925", l4), Presence::Unknown);
        assert_eq!(presence_in("[colab] Service unavailable", "l4-1214-1925", l4), Presence::Unknown);
    }

    #[test]
    fn a_list_worded_differently_still_shows_what_is_there() {
        // no line of the form the panel knows: the names are looked for in the text, as whole words
        let other = "l4-1214-1925-2    gpu-l4-s-xyz1a0-1a2b3c4d5e6f7    L4\nunnamed    gpu-t4-s-xyz1b1-7f6e5d4c3b2a1    T4\n";
        assert_eq!(presence_in(other, "l4-1214-1925-2", None), Presence::Held);
        assert_eq!(presence_in(other, "l4-1214-1925", None), Presence::Unknown);
        assert_eq!(presence_in(other, "t4-1213-0802", Some("gpu-t4-s-xyz1b1-7f6e5d4c3b2a1")), Presence::Orphan);
        assert_eq!(presence_in(other, "t4-1213-0802", Some("gpu-t4-s-xyz1b1")), Presence::Unknown);
        assert!(has_word("[grab-1765500000] x", "grab-1765500000"));
        assert!(!has_word("anything", ""));
    }
}
