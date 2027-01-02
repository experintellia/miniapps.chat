//! The Polished badge's checklist in a review: turns the automatic checks and the reviewer's answers into the
//! record polished/<app id>.json, which the store build reads (scripts/polished.py) to award the badge.

use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::LazyLock;

/// The criteria, shared with the store page and the scripts.
pub const CRITERIA_JSON: &str = include_str!("../../site/polished.json");

struct Criterion {
    id: String,
    title: String,
    auto: bool,
    may_skip: bool,
    bonus: bool,
}

static CRITERIA: LazyLock<Vec<Criterion>> = LazyLock::new(|| {
    let v: Value = serde_json::from_str(CRITERIA_JSON).expect("site/polished.json is JSON");
    let mut out = vec![];
    for s in v["sections"].as_array().into_iter().flatten() {
        let bonus = s["bonus"] == true;
        for i in s["items"].as_array().into_iter().flatten() {
            out.push(Criterion {
                id: i["id"].as_str().unwrap_or_default().into(),
                title: i["title"].as_str().unwrap_or_default().into(),
                auto: s["by"] == "auto",
                may_skip: bonus || i["may_skip"] == true,
                bonus,
            });
        }
    }
    out
});

pub struct Record {
    pub file: Vec<u8>,
    /// Titles of the required criteria that are not met, and of those nobody has answered.
    pub not_met: Vec<String>,
    pub open: Vec<String>,
}

impl Record {
    /// The same rule as `missing` in scripts/polished.py.
    pub fn earns_badge(&self) -> bool {
        self.not_met.is_empty() && self.open.is_empty()
    }
}

/// The record for the reviewed .xdc. `report` and `checks` are the bundle's report.json and polished.json,
/// `answers` what the reviewer said (criterion -> reviewer, skip or no). Where the reviewer said nothing, the
/// automatic check counts. Like scripts/check-polished.mjs --write, it starts over for a new version.
pub fn record(
    report: &Value,
    checks: &Value,
    answers: &BTreeMap<String, String>,
    today: &str,
) -> Result<Record, Vec<String>> {
    let mut problems = vec![];
    for (id, answer) in answers {
        match CRITERIA.iter().find(|c| c.id == *id) {
            None => problems.push(format!("Polished has no criterion {id:?}.")),
            Some(c) if answer == "skip" && !c.may_skip => {
                problems.push(format!("{}: applies to every app.", c.title))
            }
            Some(_) if matches!(answer.as_str(), "reviewer" | "skip" | "no") => {}
            Some(c) => problems.push(format!("{}: unknown answer {answer:?}.", c.title)),
        }
    }
    if !problems.is_empty() {
        return Err(problems);
    }
    let mut out = Map::new();
    let (mut not_met, mut open) = (vec![], vec![]);
    for c in CRITERIA.iter() {
        let answer = match answers.get(&c.id) {
            Some(a) => Some(a.as_str()),
            None => match checks["results"][&c.id]["answer"].as_str() {
                Some("auto") if c.auto => Some("auto"),
                Some("no") => Some("no"),
                _ => None,
            },
        };
        match answer {
            Some("no") if !c.bonus => not_met.push(c.title.clone()),
            None if !c.bonus => open.push(c.title.clone()),
            _ => {}
        }
        out.insert(c.id.clone(), json!(answer));
    }
    let mut rec = Map::new();
    rec.insert("version".into(), report["version"].clone());
    rec.insert("sha256".into(), report["sha256"].clone());
    // the "Before you start" note the answers are about: the badge pauses when it changes
    // (for a new version of a hand-picked app, the store page is in "listing")
    if let Some(note) = report["submission"]["before_you_start"]
        .as_str()
        .or_else(|| report["listing"]["before_you_start"].as_str())
        .filter(|n| !n.is_empty())
    {
        rec.insert("note".into(), note.into());
    }
    rec.insert("reviewed".into(), today.into());
    rec.insert("checks".into(), Value::Object(out));
    let mut text = serde_json::to_string_pretty(&Value::Object(rec)).unwrap_or_default();
    text.push('\n');
    Ok(Record {
        file: text.into_bytes(),
        not_met,
        open,
    })
}

/// The name of a criterion, such as "Dark mode".
pub fn title(id: &str) -> Option<&'static str> {
    CRITERIA
        .iter()
        .find(|c| c.id == id)
        .map(|c| c.title.as_str())
}

/// A Unix time as a UTC date, 2026-12-31 (Howard Hinnant's civil_from_days).
pub fn date(unix: i64) -> String {
    let z = unix.div_euclid(86400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report() -> Value {
        json!({ "version": "v2", "sha256": "a".repeat(64), "submission": {} })
    }
    fn auto_passed() -> Value {
        let all = CRITERIA.iter().filter(|c| c.auto);
        json!({ "results": all.map(|c| (c.id.clone(), json!({ "answer": "auto" }))).collect::<Map<_, _>>() })
    }
    fn by_hand(answer: &str) -> BTreeMap<String, String> {
        let all = CRITERIA.iter().filter(|c| !c.auto && !c.bonus);
        all.map(|c| (c.id.clone(), answer.into())).collect()
    }

    #[test]
    fn the_badge_needs_every_required_criterion() {
        let full = record(
            &report(),
            &auto_passed(),
            &by_hand("reviewer"),
            "2027-01-02",
        );
        let full = full.ok().unwrap();
        assert!(full.earns_badge());
        let v: Value = serde_json::from_slice(&full.file).unwrap();
        assert_eq!(v["reviewed"], "2027-01-02");
        assert_eq!(v["checks"]["offline"], "auto");
        assert_eq!(v["checks"]["sync"], "reviewer");
        assert_eq!(v["checks"]["undo"], Value::Null); // a bonus point never counts
        assert!(v.get("note").is_none());

        let mut some = by_hand("reviewer");
        some.remove("mobile");
        some.insert("touch".into(), "no".into());
        let r = record(&report(), &auto_passed(), &some, "2027-01-02")
            .ok()
            .unwrap();
        assert!(!r.earns_badge());
        assert_eq!(r.not_met, ["Easy to tap"]);
        assert_eq!(r.open, ["Good on a phone"]);
    }

    #[test]
    fn checks_that_did_not_run_stay_open_and_the_note_counts_against_it() {
        let mut rep = report();
        rep["submission"]["before_you_start"] = "Send it to yourself first.".into();
        let checks = json!({ "results": { "right-away": { "answer": "no" }, "sync": { "answer": "auto" } } });
        let r = record(&rep, &checks, &BTreeMap::new(), "2027-01-02")
            .ok()
            .unwrap();
        let v: Value = serde_json::from_slice(&r.file).unwrap();
        assert_eq!(v["note"], "Send it to yourself first.");
        assert_eq!(v["checks"]["right-away"], "no");
        assert_eq!(v["checks"]["offline"], Value::Null);
        assert_eq!(v["checks"]["sync"], Value::Null); // nothing but a person can confirm that one
    }

    #[test]
    fn refuses_answers_that_make_no_sense() {
        for (id, answer) in [
            ("mobile", "skip"),
            ("offline", "auto"),
            ("sync", "yes"),
            ("typo", "no"),
        ] {
            let a = BTreeMap::from([(id.to_string(), answer.to_string())]);
            assert!(
                record(&report(), &auto_passed(), &a, "2027-01-02").is_err(),
                "{id}"
            );
        }
    }

    #[test]
    fn dates() {
        assert_eq!(date(0), "1970-01-01");
        assert_eq!(date(1_709_164_800), "2024-02-29");
        assert_eq!(date(1_798_761_599), "2026-12-31");
        assert_eq!(date(1_798_761_600), "2027-01-01");
    }
}
