use std::{collections::BTreeSet, fs, io, path::Path};

use serde::Serialize;

const TIER_A: &[&str] = &[
    "room-cli",
    "browser",
    "user-computer",
    "cloud-secrets",
    "drive-safety",
    "skill-creator",
    "skills",
];
const TIER_B: &[&str] = &[
    "docx",
    "pdf",
    "pptx",
    "xlsx",
    "war-room-documents",
    "data-analysis",
    "deep-research",
    "cross-family-review",
    "humanizer",
    "hyperframes",
    "hyperframes-registry",
    "media-use",
    "impeccable",
];

fn description(name: &str) -> &'static str {
    match name {
        "room-cli" => "Zendo's own controls: threads, projects, settings, previews",
        "browser" => "Opens pages in the sidebar browser (G5) or your Mac app's browser",
        "user-computer" => "Runs commands and moves files on your Mac",
        "cloud-secrets" => "Gets API keys into a .env without them showing in chat",
        "drive-safety" => "The rules for your drives, grants and deletes",
        "skill-creator" => "Builds and benchmarks new skills",
        "skills" => "The index card: knows the parked skills and how to wake one",
        "docx" => "Create, read and edit Word documents",
        "pdf" => "Anything PDF: extract, merge, split, fill forms, OCR",
        "pptx" => "Create, read and edit PowerPoint decks",
        "xlsx" => "Spreadsheets in or out (xlsx / csv / tsv)",
        "war-room-documents" => "Your house rules for document work, all formats",
        "data-analysis" => "Analyse data, answers with verified numbers",
        "deep-research" => "Multi-source research, written cited report",
        "cross-family-review" => "A different model family reviews finished work",
        "humanizer" => "Strips AI tells from prose under your name",
        "hyperframes" => "Make, edit and render video (HTML to MP4)",
        "hyperframes-registry" => "~450 ready-made video blocks and effects",
        "media-use" => "A video's assets: music, SFX, images, voiceover",
        "impeccable" => "Design craft: polish and critique pages and UI",
        "reverse-engineer-anything" => "REA — reverse-engineer apps and binaries (Claude only)",
        _ => "",
    }
}

#[derive(Serialize)]
struct Skill {
    name: String,
    info: &'static str,
    on: bool,
}

impl Skill {
    fn new(name: &str, on: bool) -> Self {
        Self { name: name.into(), info: description(name), on }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SkillsState {
    tier_a: Vec<Skill>,
    tier_b: Vec<Skill>,
    extras: Vec<Skill>,
    parked: Vec<Skill>,
}

fn directories(path: &Path, skip_hidden: bool) -> io::Result<BTreeSet<String>> {
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(BTreeSet::new()),
        Err(error) => return Err(error),
    };
    let mut names = BTreeSet::new();
    for entry in entries {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        if skip_hidden && name.starts_with('.') {
            continue;
        }
        // Active skills can be links into the library; check type only.
        let kind = entry.file_type()?;
        let is_dir = kind.is_dir() || (kind.is_symlink() && match fs::metadata(entry.path()) {
            Ok(metadata) => metadata.is_dir(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => false,
            Err(error) => return Err(error),
        });
        if is_dir {
            names.insert(name);
        }
    }
    Ok(names)
}

pub(super) fn read(home: &Path) -> io::Result<SkillsState> {
    let mut active = directories(&home.join(".claude/skills"), true)?;
    active.remove("synced");
    let library = directories(&home.join("skills-library"), false)?;
    let tier = |names: &[&str]| names.iter().map(|&name| Skill::new(name, active.contains(name))).collect();
    let outside_tiers = |name: &str| !TIER_A.contains(&name) && !TIER_B.contains(&name);
    Ok(SkillsState {
        tier_a: tier(TIER_A),
        tier_b: tier(TIER_B),
        extras: active.iter().filter(|name| outside_tiers(name)).map(|name| Skill::new(name, true)).collect(),
        parked: library.difference(&active).filter(|name| outside_tiers(name)).map(|name| Skill::new(name, false)).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{os::unix::fs::symlink, path::PathBuf, time::{SystemTime, UNIX_EPOCH}};

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn skills_state_reads_agent_home_fixture() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("zendo-skills-{}-{stamp}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let fixture = Fixture(path);
        let home = &fixture.0;
        let missing = read(home).unwrap();
        assert!(missing.extras.is_empty() && missing.parked.is_empty());
        assert!(missing.tier_a.iter().chain(&missing.tier_b).all(|skill| !skill.on));
        for path in [
            ".claude/skills/room-cli", ".claude/skills/.hidden", ".claude/skills/synced",
            ".claude/skills/z-extra", ".claude/skills/a-extra", "skills-library/a-extra",
            "skills-library/z-parked", "skills-library/reverse-engineer-anything", "skills-library/pdf",
            "skills-library/xlsx",
        ] { fs::create_dir_all(home.join(path)).unwrap(); }
        fs::write(home.join(".claude/skills/not-dir"), "").unwrap();
        fs::write(home.join("skills-library/not-dir"), "").unwrap();
        symlink(home.join("skills-library/pdf"), home.join(".claude/skills/pdf")).unwrap();
        let state = read(home).unwrap();
        fn names(rows: &[Skill]) -> Vec<&str> {
            rows.iter().map(|row| row.name.as_str()).collect()
        }
        assert_eq!(names(&state.tier_a), TIER_A);
        assert_eq!(names(&state.tier_b), TIER_B);
        assert!(state.tier_a[0].on && !state.tier_a[1].on);
        assert!(!state.tier_b[0].on && state.tier_b[1].on && !state.tier_b[3].on);
        assert_eq!(names(&state.extras), ["a-extra", "z-extra"]);
        assert_eq!(names(&state.parked), ["reverse-engineer-anything", "z-parked"]);
        assert!(state.extras.iter().all(|row| row.on && row.info.is_empty()));
        assert!(state.parked.iter().all(|row| !row.on));
        assert_eq!(state.parked[0].info, "REA — reverse-engineer apps and binaries (Claude only)");
        let json = serde_json::to_value(&state).unwrap();
        assert_eq!(json["tierA"][0]["on"], true);
        assert_eq!(json["tierB"][1]["name"], "pdf");
    }
}
