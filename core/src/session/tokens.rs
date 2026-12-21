//! Tokens a session spent, from its `usage` readings (docs/observability.md `tokens`). A session's totals only grow,
//! so its use is the change since the last saved total. A drop (resume drift or a restarted counter) reports zero and
//! re-anchors the base instead of recounting the whole cumulative total.
//!
//! That contract is the one every reader shares — the result endpoint hands a gate runner the session's
//! totals, a loop run reports the change across its own turn — so each harness has to arrive here as
//! session totals, whatever it reports natively. Claude, Codex, Pi and OpenCode already do. Antigravity
//! doesn't: its ACP `turnUsage` is cumulative only within one prompt, steer or compaction, and starts
//! again from that segment's first model call (proved against the server's journal, 2026-12-19, where a
//! steered turn reset mid-request). `folded` turns those segments into session totals at append time, in
//! the session layer rather than the protocol, because the journal outlives the harness process: a
//! protocol-side accumulator would lose every earlier turn the first time a session slept and resumed.

use crate::runtime::Kind;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// `input` is new input: never the cache reads (`cached`) or writes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Tokens {
    pub input: u64,
    pub cached: u64,
    pub cache_write: u64,
    pub output: u64,
}

impl Tokens {
    /// A `usage` reading's running totals, if it has them.
    pub fn of(usage: &Value, harness: Kind) -> Option<Self> {
        let totals = usage.get("tokens").filter(|totals| totals.is_object())?;
        let count = |key: &str| totals[key].as_u64().unwrap_or(0);
        let cached = count("cacheRead");
        // Codex counts cache reads inside its input.
        let input = match harness {
            Kind::Codex => count("input").saturating_sub(cached),
            _ => count("input"),
        };
        Some(Self {
            input,
            cached,
            cache_write: count("cacheWrite"),
            output: count("output"),
        })
    }

    /// Every token, however it was billed.
    pub fn total(self) -> u64 {
        self.input
            .saturating_add(self.cached)
            .saturating_add(self.cache_write)
            .saturating_add(self.output)
    }

    /// The segment a `usage` reading counted on its own, and its counts so far. Only Antigravity
    /// reports this way (`turnTokens`, written by the ACP protocol); a reading with session totals
    /// already in it has no segment to fold.
    pub fn segment(usage: &Value) -> Option<(String, Self)> {
        let turn = usage.get("turnTokens").filter(|turn| turn.is_object())?;
        let name = turn["turn"].as_str().filter(|name| !name.is_empty())?;
        let count = |key: &str| turn[key].as_u64().unwrap_or(0);
        Some((
            name.to_owned(),
            Self {
                input: count("input"),
                cached: count("cacheRead"),
                cache_write: count("cacheWrite"),
                output: count("output"),
            },
        ))
    }

    /// These session totals with one segment reading folded in. `anchor` is the last segment reading
    /// the session saw, so a segment that is still running contributes only what it spent since that
    /// reading, while a new segment contributes all of itself. A segment whose total fell is a new
    /// segment wearing the old one's name — the protocol names prompts, steers and compactions apart,
    /// but a harness that restarts its counter somewhere we don't see would otherwise have the rest of
    /// that work silently dropped as a negative change. A single field falling while the total grows is
    /// a correction, and only that field's change is lost.
    pub fn folded(self, anchor: Option<&(String, Self)>, turn: &str, counts: Self) -> Self {
        let spent = match anchor {
            Some((name, last)) if name == turn && counts.total() >= last.total() => Self {
                input: counts.input.saturating_sub(last.input),
                cached: counts.cached.saturating_sub(last.cached),
                cache_write: counts.cache_write.saturating_sub(last.cache_write),
                output: counts.output.saturating_sub(last.output),
            },
            _ => counts,
        };
        Self {
            input: self.input.saturating_add(spent.input),
            cached: self.cached.saturating_add(spent.cached),
            cache_write: self.cache_write.saturating_add(spent.cache_write),
            output: self.output.saturating_add(spent.output),
        }
    }

    /// These totals as a `usage` reading carries them, beside the segment that produced them. The GUI
    /// only shows a token breakdown for a reading with both, and `last` is the running segment here —
    /// Claude's is its finished turn, Codex's its last model call, so there's no one meaning to match
    /// beyond "the work this reading is about".
    pub fn stamp(self, usage: &mut Value, last: Self) {
        usage["tokens"] = json!({"input":self.input,"output":self.output,"cacheRead":self.cached,
            "cacheWrite":self.cache_write,"total":self.total()});
        usage["lastUsage"] = json!({"input":last.input,"output":last.output,"cacheRead":last.cached,
            "cacheWrite":last.cache_write,"totalTokens":last.total()});
    }

    /// What a loop run's turn used, as the website saves it on the run's row (ADR 20261111-222523).
    pub fn report(self, run: &Run, session: &str, harness: Kind, model: Option<&str>) -> Value {
        json!({"action":"tokens","request":run.request,"session":session,"tokens":{
            "harness":harness,"model":crate::observability::public_model(model),"completed":run.completed,
            "input":self.input,"output":self.output,"cacheRead":self.cached,"cacheWrite":self.cache_write}})
    }

    /// Spent between the `last` saved totals and these. A drop reports zero so the caller re-anchors on `self`
    /// instead of recounting a cumulative total from zero.
    pub fn since(self, last: Self) -> Self {
        if self.output < last.output {
            return Self::default();
        }
        Self {
            input: self.input.saturating_sub(last.input),
            cached: self.cached.saturating_sub(last.cached),
            cache_write: self.cache_write.saturating_sub(last.cache_write),
            output: self.output - last.output,
        }
    }
}

/// A loop run's turn that just ended: its prompt, the session's totals when the turn began, and whether it completed.
pub(crate) struct Run {
    pub request: String,
    pub base: Tokens,
    pub completed: bool,
}

impl Run {
    /// What the turn used, given the totals now. None when unsure: the count dropped or restarted.
    pub fn spent(&self, now: Tokens) -> Option<Tokens> {
        let spent = now.since(self.base);
        (spent != Tokens::default()).then_some(spent)
    }
}

/// Whether `request` is a loop run's prompt. The website names a run `auto_<loop>_<due>`, and a fresh thread's prompt
/// adds `_p`.
pub(crate) fn loop_run(request: &str) -> bool {
    let run = request.strip_suffix("_p").unwrap_or(request);
    run.strip_prefix("auto_")
        .and_then(|rest| rest.split_once('_'))
        .is_some_and(|(id, due)| {
            id.len() == 32
                && id.bytes().all(|b| b.is_ascii_hexdigit())
                && !due.is_empty()
                && due.bytes().all(|b| b.is_ascii_digit())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn counts(input: u64, cached: u64, output: u64) -> Tokens {
        Tokens { input, cached, cache_write: 0, output }
    }

    /// The weighting the removed App sidecar used, kept so spend stays comparable: new input
    /// whole, cache reads at a tenth, writes at 1.25, output at five. Repeated here so a change in
    /// what these fields mean has to argue with the numbers Paul was actually charged.
    fn weighted(tokens: Tokens) -> f64 {
        tokens.input as f64
            + 0.1 * tokens.cached as f64
            + 1.25 * tokens.cache_write as f64
            + 5.0 * tokens.output as f64
    }

    /// Run 26's Builder and its re-ask, which between them were charged millions of assumed tokens.
    /// As two prompts in one session they're 320,735 and 174,939 weighted, and the session total is
    /// their sum rather than whichever prompt happened to report last.
    #[test]
    fn segments_fold_into_session_totals() {
        let builder = counts(94_322, 1_286_530, 19_552);
        let reask = counts(57_345, 456_290, 14_393);
        assert_eq!(builder.total(), 1_400_404);
        assert_eq!(weighted(builder).round(), 320_735.0);
        assert_eq!(weighted(reask).round(), 174_939.0);

        // The Builder streams: its first call, a middle one, the final reading, then the turn-end
        // snapshot repeating that final reading. Only the changes count.
        let mut totals = Tokens::default();
        let mut anchor = None;
        for reading in [
            counts(3_207, 13_027, 437),
            counts(22_645, 50_463, 824),
            builder,
            builder,
        ] {
            totals = totals.folded(anchor.as_ref(), "builder", reading);
            anchor = Some(("builder".to_owned(), reading));
        }
        assert_eq!(totals, builder);

        // A second prompt starts its counter again. Its first reading is smaller than the Builder's
        // last in every field, which is a new segment, not a session that un-spent tokens.
        totals = totals.folded(anchor.as_ref(), "reask", counts(3_290, 13_024, 545));
        anchor = Some(("reask".to_owned(), counts(3_290, 13_024, 545)));
        totals = totals.folded(anchor.as_ref(), "reask", reask);
        assert_eq!(totals, counts(151_667, 1_742_820, 33_945));
        assert_eq!(weighted(totals).round(), 495_674.0);

        // A counter that restarts somewhere Core doesn't see — the same name, a smaller total — is a
        // new segment wearing the old name. Reading it as a change would drop the rest of that work.
        let anchor = Some(("turn".to_owned(), counts(14_236, 111_338, 1_280)));
        let totals = counts(14_236, 111_338, 1_280)
            .folded(anchor.as_ref(), "turn", counts(2_499, 31_063, 114));
        assert_eq!(totals, counts(16_735, 142_401, 1_394));

        // One field corrected downwards while the segment grows loses only that field's change.
        let anchor = Some(("turn".to_owned(), counts(1_000, 10_000, 100)));
        let totals = counts(1_000, 10_000, 100)
            .folded(anchor.as_ref(), "turn", counts(900, 20_000, 150));
        assert_eq!(totals, counts(1_000, 20_000, 150));
    }

    #[test]
    fn a_segment_needs_a_name_and_a_stamp_reads_back_as_totals() {
        let mut usage = json!({"contextUsage":{"tokens":75_960,"contextWindow":1_048_576},
            "turnTokens":{"turn":"builder","input":94_322,"output":19_552,"cacheRead":1_286_530,
                "cacheWrite":0,"thought":13_468,"total":1_400_404}});
        let (turn, segment) = Tokens::segment(&usage).unwrap();
        assert_eq!(turn, "builder");
        // Thought tokens are already inside output, so they don't appear again anywhere.
        assert_eq!(segment, counts(94_322, 1_286_530, 19_552));
        segment.stamp(&mut usage, segment);
        assert_eq!(Tokens::of(&usage, Kind::Antigravity), Some(segment));
        assert_eq!(usage["tokens"]["total"], 1_400_404);
        assert_eq!(usage["lastUsage"]["totalTokens"], 1_400_404);

        // Counts with no segment, and a context-only reading, aren't segments to fold.
        assert_eq!(Tokens::segment(&json!({"turnTokens":{"input":1,"output":1}})), None);
        assert_eq!(Tokens::segment(&json!({"contextUsage":{"tokens":1}})), None);
    }
}
