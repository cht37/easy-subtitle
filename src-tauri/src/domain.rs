use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    /// Absolute index in the container, not the index among audio streams.
    pub index: u32,
    pub codec: String,
    pub channels: u32,
    #[serde(default)]
    pub channel_layout: Option<String>,
    pub language: Option<String>,
    pub title: Option<String>,
    pub is_default: bool,
}

/// Old drafts used the CPU small model and keep that provenance on reload.
#[cfg_attr(feature = "agent-cli", derive(clap::ValueEnum))]
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RecognitionMode {
    #[default]
    Fast,
    Dialogue,
    Film,
}

impl RecognitionMode {
    pub fn enhanced(self) -> bool {
        self != Self::Fast
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub path: Option<PathBuf>,
    #[serde(default)]
    pub sample: Option<String>,
    pub duration_ms: u64,
    pub video_codec: Option<String>,
    pub width: u32,
    pub height: u32,
    pub tracks: Vec<AudioTrack>,
}

impl Media {
    pub fn path(&self) -> anyhow::Result<&std::path::Path> {
        self.path
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("请先导入影片"))
    }
    pub fn default_track(&self) -> Option<u32> {
        self.tracks
            .iter()
            .find(|t| t.is_default)
            .or(self.tracks.first())
            .map(|t| t.index)
    }
    pub fn check_track(&self, track: u32) -> anyhow::Result<()> {
        anyhow::ensure!(!self.tracks.is_empty(), "影片没有音轨，无法从声音生成字幕");
        anyhow::ensure!(
            self.tracks.iter().any(|t| t.index == track),
            "找不到所选音轨，请重新选择"
        );
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Cue {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    #[serde(default)]
    pub translation: String,
    #[serde(default)]
    pub source_ids: Vec<String>,
    #[serde(default)]
    pub edited: bool,
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub version: u64,
}

impl Cue {
    pub fn new(start_ms: u64, end_ms: u64, text: String) -> Self {
        Self {
            id: id(),
            start_ms,
            end_ms,
            text,
            translation: String::new(),
            source_ids: vec![],
            edited: false,
            locked: false,
            version: 1,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub tokens: Vec<Token>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Waiting,
    Reading,
    Recognizing,
    Composing,
    Complete,
    Cancelled,
    Failed,
    Silent,
}

impl Stage {
    pub fn active(self) -> bool {
        matches!(self, Self::Reading | Self::Recognizing | Self::Composing)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub media: Media,
    /// Only set by file import. Older databases have no source fingerprint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub import_key: Option<String>,
    pub track: Option<u32>,
    pub language: String,
    #[serde(default)]
    pub recognition_mode: RecognitionMode,
    #[serde(default)]
    pub recognition_device: Option<String>,
    pub detected_language: Option<String>,
    pub job_id: Option<String>,
    pub stage: Stage,
    pub processed_ms: u64,
    pub error: Option<String>,
    pub updated_at: u64,
    /// Edit revision only. Appending a stable recognition batch never invalidates an in-flight edit.
    pub revision: u64,
}

impl ProjectInfo {
    /// A retry may replace generated cues only. Edited and finished work is
    /// opened normally and requires an explicit, separate transcription.
    pub fn can_retry(&self) -> bool {
        self.job_id.is_some()
            && self.revision == 0
            && matches!(self.stage, Stage::Cancelled | Stage::Failed | Stage::Silent)
    }

    pub fn new(name: String, media: Media) -> Self {
        Self {
            id: id(),
            name,
            import_key: None,
            track: media.default_track(),
            media,
            language: "auto".into(),
            recognition_mode: RecognitionMode::Fast,
            recognition_device: None,
            detected_language: None,
            job_id: None,
            stage: Stage::Waiting,
            processed_ms: 0,
            error: None,
            updated_at: now_ms(),
            revision: 0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Project {
    pub info: ProjectInfo,
    pub cues: Vec<Cue>,
}

pub struct Batch {
    pub stage: Stage,
    pub processed_ms: u64,
    pub language: Option<String>,
    pub device: Option<String>,
    pub segments: Vec<Segment>,
    pub cues: Vec<Cue>,
}

impl Batch {
    pub fn progress(stage: Stage, processed_ms: u64) -> Self {
        Self {
            stage,
            processed_ms,
            language: None,
            device: None,
            segments: Vec::new(),
            cues: Vec::new(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub revision: u64,
    pub remove_ids: Vec<String>,
    pub insert: Vec<Cue>,
}
