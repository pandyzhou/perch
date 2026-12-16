//! The typed fields and defaults of plugin.yaml. Validation lives in `validate`.

use std::{collections::BTreeMap, fmt};

use serde::{
    de::{MapAccess, Visitor},
    Deserialize, Deserializer, Serialize,
};
use serde_json::{json, Value};

use crate::page;

pub const MANIFEST: &str = "plugin.yaml";
pub const COMFY_RUNTIME: &str = "comfyui";
/// A proxy target, deliberately not a valid plugin id.
pub const COMFY_ALIAS: &str = "_comfy";
pub(super) const COMFY_DIR: &str = "/content/ComfyUI";
/// The download tokens a plugin may declare.
pub const TOKEN_NAMES: [&str; 2] = ["huggingface", "civitai"];

/// An empty YAML value (`key:` with nothing after it) reads as the default.
fn nullable<'de, D, T>(d: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de> + Default,
{
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

/// A YAML mapping of text to text, in the order written.
#[derive(Clone, Debug, Default)]
pub struct Pairs(pub Vec<(String, String)>);

impl<'de> Deserialize<'de> for Pairs {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct PairsVisitor;
        impl<'de> Visitor<'de> for PairsVisitor {
            type Value = Pairs;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a mapping of names to text")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Pairs, A::Error> {
                let mut out = Vec::new();
                while let Some((k, v)) = map.next_entry::<String, String>()? {
                    out.push((k, v));
                }
                Ok(Pairs(out))
            }
        }
        d.deserialize_map(PairsVisitor)
    }
}

fn default_gpu() -> String {
    "required".into()
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub kind: String,
    pub description: Option<String>,
    pub author: Option<String>,
    #[serde(default = "default_gpu")]
    pub gpu: String,
    #[serde(default)]
    pub vram_gb: f64,
    #[serde(default, deserialize_with = "nullable")]
    pub variants: Vec<Variant>,
    #[serde(default, deserialize_with = "nullable")]
    pub tokens: Vec<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub downloads: Vec<Download>,
    #[serde(default, deserialize_with = "nullable")]
    pub settings: Vec<Setting>,
    #[serde(default, deserialize_with = "nullable")]
    pub machine: Machine,
    #[serde(default, deserialize_with = "nullable")]
    pub syncs: Vec<SyncDecl>,
    pub web_ui: Option<WebUi>,
    /// The page as written; `check_manifest` reads it again with its types into `spec`, so its
    /// errors do not hide the rest of the plugin.
    pub page: Option<Value>,
    /// The service speaks OpenAI's API (docs/architecture.md).
    pub api: Option<Api>,
    /// While set, the plugin cannot be deployed: the text says why (one line, at most 300 characters).
    pub placeholder: Option<String>,
    /// The page with its types (docs/architecture.md), when `page:` reads.
    #[serde(skip)]
    pub spec: Option<page::Page>,
}

const DEFAULT_API_PATH: &str = "/v1";
const DEFAULT_IMAGE_PX: u32 = 1536;

/// `api:` of plugin.yaml: what the plugin's service speaks.
#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Api {
    /// Empty only when `kind` is missing: `check_api` refuses that (an empty `api: {}` is dropped
    /// when the manifest is read).
    #[serde(default)]
    pub kind: String,
    /// Base path on the service (default `/v1`).
    pub path: Option<String>,
    /// `llamacpp` or `none` (default).
    pub caps: Option<String>,
    /// A `text` setting whose deployed value is the model id.
    pub model_setting: Option<String>,
    /// Offered through the panel's `/v1` (default true).
    pub expose: Option<bool>,
    /// With `caps: none`: whether pictures may be sent (default false).
    pub vision: Option<bool>,
    /// Long side of the pictures sent, 256-4096 (default 1536).
    pub image_max_px: Option<u32>,
}

// used by chat.rs and openai.rs (docs/architecture.md)
impl Api {
    pub fn path(&self) -> &str {
        self.path.as_deref().unwrap_or(DEFAULT_API_PATH)
    }

    pub fn caps(&self) -> &str {
        self.caps.as_deref().unwrap_or("none")
    }

    pub fn expose(&self) -> bool {
        self.expose.unwrap_or(true)
    }

    pub fn vision(&self) -> bool {
        self.vision.unwrap_or(false)
    }

    pub fn image_max_px(&self) -> u32 {
        self.image_max_px.unwrap_or(DEFAULT_IMAGE_PX)
    }

    /// As `GET /api/plugins` shows it: every key, defaults filled in.
    pub(super) fn json(&self) -> Value {
        json!({
            "kind": self.kind,
            "path": self.path(),
            "caps": self.caps(),
            "model_setting": self.model_setting,
            "expose": self.expose(),
            "vision": self.vision(),
            "image_max_px": self.image_max_px(),
        })
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Variant {
    pub id: String,
    pub name: Option<String>,
    #[serde(default)]
    pub vram_gb: f64,
    pub when: Option<When>,
    #[serde(default, deserialize_with = "nullable")]
    pub env: BTreeMap<String, String>,
    #[serde(default, deserialize_with = "nullable")]
    pub downloads: Vec<Download>,
}

impl Variant {
    pub fn display_name(&self) -> String {
        self.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| self.id.clone())
    }
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct When {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gpu: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_vram_gb: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_vram_gb: Option<f64>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Download {
    pub url: String,
    pub path: String,
    pub size: Option<u64>,
    pub sha256: Option<String>,
    pub when: Option<String>,
    pub name: Option<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub label: Option<String>,
    pub help: Option<String>,
    pub default: Option<Value>,
    #[serde(default)]
    pub required: bool,
    pub applies: Option<String>,
    pub options: Option<Vec<Value>>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub step: Option<f64>,
    pub folders: Option<Pairs>,
    pub default_folder: Option<String>,
    /// text only: a non-empty value must match (regex crate syntax).
    pub pattern: Option<String>,
    /// text only: what the page says when the value does not match.
    pub pattern_message: Option<String>,
}

impl Setting {
    pub fn label(&self) -> String {
        self.label.clone().filter(|l| !l.trim().is_empty()).unwrap_or_else(|| self.id.clone())
    }

    /// Sent to running machines at once (a `models` setting always is).
    pub fn live(&self) -> bool {
        self.kind == "models" || self.applies.as_deref() == Some("live")
    }

    pub(crate) fn folder_list(&self) -> Vec<(String, String)> {
        self.folders.as_ref().map(|p| p.0.clone()).unwrap_or_default()
    }

    pub(super) fn default_folder(&self) -> Option<String> {
        self.default_folder.clone().or_else(|| self.folder_list().first().map(|f| f.0.clone()))
    }
}

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct Machine {
    /// Absent for independent services, including older deployments of MOSS.
    pub runtime: Option<String>,
    /// Relative to the shared runtime's workflows folder.
    pub workflow: Option<String>,
    pub setup: Option<String>,
    pub start: Option<String>,
    pub health: Option<String>,
    pub ready_timeout: Option<u64>,
    pub background: Option<String>,
    pub restart: Option<bool>,
    pub stop_timeout: Option<u64>,
    #[serde(default, deserialize_with = "nullable")]
    pub env: BTreeMap<String, String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SyncDecl {
    pub name: String,
    pub path: String,
    pub mode: String,
    pub restore: Option<String>,
    pub max_file_mb: Option<u64>,
    #[serde(default, deserialize_with = "nullable")]
    pub exclude: Vec<String>,
    #[serde(default, deserialize_with = "nullable")]
    pub kinds: Vec<String>,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct WebUi {
    pub title: Option<String>,
    pub path: Option<String>,
    #[serde(default)]
    pub mirror: bool,
    pub mirror_skip: Option<Vec<String>>,
}

impl WebUi {
    pub(super) fn start_path(&self) -> String {
        self.path.clone().filter(|p| !p.is_empty()).unwrap_or_else(|| "/".into())
    }

    pub(super) fn skip(&self) -> Vec<String> {
        self.mirror_skip.clone().unwrap_or_else(|| vec!["/api/".into()])
    }
}
