//! Study-plan data model, state, filtering and persistence.
//!
//! This is the heart of the app: the 23-topic curriculum (mirroring the
//! original `study_plan_schedule-v2 2.xlsx`), the mutable state
//! (statuses + notes + filters), search/filter logic, and the
//! line-based serialization used for localStorage.

pub const SYSTEMS: [&str; 3] = ["Cardiology & HTN", "Pulmonary", "Hematology"];
pub const STATUS_LABELS: [&str; 3] = ["لم يبدأ", "جاري", "مكتمل"];

#[derive(Clone, Copy)]
pub struct Topic {
    pub id: u32,
    pub system: u8,
    pub order: u32,
    pub name: &'static str,
    pub day: u32,
}

/// The full curriculum — identical to rows 3..25 of the source spreadsheet.
pub const TOPICS: [Topic; 23] = [
    Topic { id: 1, system: 0, order: 1, name: "ECG: Basic Consideration", day: 1 },
    Topic { id: 2, system: 0, order: 2, name: "Approach to Chest Pain", day: 1 },
    Topic { id: 3, system: 0, order: 3, name: "Approach to Syncope", day: 1 },
    Topic { id: 4, system: 0, order: 4, name: "Approach to Dyspnea", day: 1 },
    Topic { id: 5, system: 0, order: 5, name: "Ischemic Heart Disease (ACS)", day: 2 },
    Topic { id: 6, system: 0, order: 6, name: "Ischemic Heart Disease (Chronic)", day: 2 },
    Topic { id: 7, system: 0, order: 7, name: "Approach to Dyslipidemia", day: 2 },
    Topic { id: 8, system: 0, order: 8, name: "Management of Hypertension", day: 2 },
    Topic { id: 9, system: 0, order: 9, name: "Approach to Arrhythmias", day: 2 },
    Topic { id: 10, system: 0, order: 10, name: "Approach to Shock", day: 2 },
    Topic { id: 11, system: 0, order: 11, name: "Heart Failure", day: 3 },
    Topic { id: 12, system: 1, order: 1, name: "Approach to Cough", day: 3 },
    Topic { id: 13, system: 1, order: 2, name: "Approach to Hemoptysis", day: 3 },
    Topic { id: 14, system: 1, order: 3, name: "Pleural Effusion & Empyema", day: 3 },
    Topic { id: 15, system: 1, order: 4, name: "Bronchial Asthma", day: 4 },
    Topic { id: 16, system: 1, order: 5, name: "COPD", day: 4 },
    Topic { id: 17, system: 1, order: 6, name: "Suppurative Lung Diseases", day: 4 },
    Topic { id: 18, system: 1, order: 7, name: "Interstitial Lung Disease", day: 4 },
    Topic { id: 19, system: 1, order: 8, name: "Lung Cancer", day: 4 },
    Topic { id: 20, system: 2, order: 1, name: "Anemia: Approach & Classification", day: 5 },
    Topic { id: 21, system: 2, order: 2, name: "Anemia: Iron Deficiency", day: 5 },
    Topic { id: 22, system: 2, order: 3, name: "Anemia: Megaloblastic", day: 5 },
    Topic { id: 23, system: 2, order: 4, name: "Hemolytic Disorders", day: 5 },
];

pub struct State {
    pub statuses: Vec<u8>,
    pub notes: Vec<String>,
    pub search: String,
    pub filter_system: i32,
    pub filter_day: i32,
    pub filter_status: i32,
}

impl State {
    pub fn new() -> Self {
        State {
            statuses: vec![0; TOPICS.len()],
            notes: vec![String::new(); TOPICS.len()],
            search: String::new(),
            filter_system: -1,
            filter_day: -1,
            filter_status: -1,
        }
    }

    fn index_of(id: u32) -> Option<usize> {
        TOPICS.iter().position(|t| t.id == id)
    }

    pub fn set_status(&mut self, id: u32, status: u32) {
        if status > 2 {
            return;
        }
        if let Some(i) = Self::index_of(id) {
            self.statuses[i] = status as u8;
        }
    }

    pub fn set_note(&mut self, id: u32, note: String) {
        if let Some(i) = Self::index_of(id) {
            self.notes[i] = note;
        }
    }

    /// Indices (into TOPICS) of topics matching the current filters.
    pub fn visible(&self) -> Vec<usize> {
        let q = self.search.to_lowercase();
        let mut out = Vec::new();
        for (i, t) in TOPICS.iter().enumerate() {
            if self.filter_system >= 0 && t.system as i32 != self.filter_system {
                continue;
            }
            if self.filter_day >= 0 && t.day as i32 != self.filter_day {
                continue;
            }
            if self.filter_status >= 0 && self.statuses[i] as i32 != self.filter_status {
                continue;
            }
            if !q.is_empty() {
                let hit = t.name.to_lowercase().contains(q.as_str())
                    || SYSTEMS[t.system as usize].to_lowercase().contains(q.as_str())
                    || self.notes[i].to_lowercase().contains(q.as_str());
                if !hit {
                    continue;
                }
            }
            out.push(i);
        }
        out
    }

    /// (total, completed) counts for one system.
    pub fn system_stats(&self, system: usize) -> (u32, u32) {
        let mut total = 0;
        let mut done = 0;
        for (i, t) in TOPICS.iter().enumerate() {
            if t.system as usize != system {
                continue;
            }
            total += 1;
            if self.statuses[i] == 2 {
                done += 1;
            }
        }
        (total, done)
    }

    /// (total, completed) across every system.
    pub fn overall(&self) -> (u32, u32) {
        let total = TOPICS.len() as u32;
        let done = self.statuses.iter().filter(|&&s| s == 2).count() as u32;
        (total, done)
    }

    pub fn doing(&self) -> u32 {
        self.statuses.iter().filter(|&&s| s == 1).count() as u32
    }

    /// Compact persistence format:
    ///
    /// ```text
    /// v3
    /// <id>\t<status>\t<escaped notes>
    /// ...
    /// ```
    pub fn serialize(&self) -> String {
        let mut s = String::from("v3\n");
        for (i, t) in TOPICS.iter().enumerate() {
            s.push_str(&format!(
                "{}\t{}\t{}\n",
                t.id,
                self.statuses[i],
                escape_field(&self.notes[i])
            ));
        }
        s
    }

    /// Inverse of [`State::serialize`]; anything unexpected falls back to defaults.
    pub fn deserialize(src: &str) -> State {
        let mut st = State::new();
        let mut lines = src.lines();
        if lines.next().unwrap_or("") != "v3" {
            return st;
        }
        for line in lines {
            let mut parts = line.splitn(3, '\t');
            let id: u32 = match parts.next().and_then(|p| p.parse().ok()) {
                Some(v) => v,
                None => continue,
            };
            let status: u8 = match parts.next().and_then(|p| p.parse().ok()) {
                Some(v) => v,
                None => continue,
            };
            let note = parts.next().unwrap_or("");
            if status > 2 {
                continue;
            }
            st.set_status(id, status as u32);
            st.set_note(id, unescape_field(note));
        }
        st
    }
}

fn escape_field(s: &str) -> String {
    s.replace('\\', "\\\\").replace('\t', "\\t").replace('\n', "\\n")
}

fn unescape_field(s: &str) -> String {
    let mut out = String::new();
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('t') => out.push('\t'),
                Some('n') => out.push('\n'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn curriculum_matches_spreadsheet() {
        assert_eq!(TOPICS.len(), 23);
        let cardio = TOPICS.iter().filter(|t| t.system == 0).count();
        let pulm = TOPICS.iter().filter(|t| t.system == 1).count();
        let hema = TOPICS.iter().filter(|t| t.system == 2).count();
        assert_eq!((cardio, pulm, hema), (11, 8, 4));
        assert_eq!(TOPICS[0].name, "ECG: Basic Consideration");
        assert_eq!(TOPICS[10].name, "Heart Failure");
        assert_eq!(TOPICS[11].name, "Approach to Cough");
        assert_eq!(TOPICS[19].name, "Anemia: Approach & Classification");
        assert_eq!(TOPICS[22].name, "Hemolytic Disorders");
        // suggested days
        assert_eq!(TOPICS[0].day, 1);
        assert_eq!(TOPICS[4].day, 2);
        assert_eq!(TOPICS[11].day, 3);
        assert_eq!(TOPICS[14].day, 4);
        assert_eq!(TOPICS[19].day, 5);
        // ids are 1..=23 in order
        for (i, t) in TOPICS.iter().enumerate() {
            assert_eq!(t.id as usize, i + 1);
        }
    }

    #[test]
    fn default_state_is_blank() {
        let st = State::new();
        assert_eq!(st.statuses, vec![0; 23]);
        assert_eq!(st.notes, vec![String::new(); 23]);
        assert_eq!(st.overall(), (23, 0));
        assert_eq!(st.visible().len(), 23);
    }

    #[test]
    fn search_matches_topics_systems_and_notes() {
        let mut st = State::new();
        st.search = "anemia".into();
        assert_eq!(st.visible().len(), 3);
        st.search = "COPD".into();
        assert_eq!(st.visible().len(), 1);
        st.search = "hematology".into();
        assert_eq!(st.visible().len(), 4);
        st.search = "zzz-nothing".into();
        assert_eq!(st.visible().len(), 0);
        st.search = String::new();
        st.set_note(1, "ECG review مراجعة".into());
        st.search = "مراجعة".into();
        assert_eq!(st.visible(), vec![0]);
    }

    #[test]
    fn day_and_system_filters() {
        let mut st = State::new();
        st.filter_day = 5;
        assert_eq!(st.visible().len(), 4);
        st.filter_day = 3;
        assert_eq!(st.visible().len(), 4);
        st = State::new();
        st.filter_system = 1;
        assert_eq!(st.visible().len(), 8);
        st.filter_system = 2;
        assert_eq!(st.visible().len(), 4);
        st = State::new();
        st.filter_system = 0;
        st.filter_day = 4;
        assert_eq!(st.visible().len(), 0); // cardiology has no day-4 topics
    }

    #[test]
    fn status_filter_and_counts() {
        let mut st = State::new();
        st.set_status(1, 2);
        st.set_status(2, 1);
        st.set_status(23, 2);
        assert_eq!(st.overall(), (23, 2));
        assert_eq!(st.doing(), 1);
        assert_eq!(st.system_stats(0), (11, 1));
        assert_eq!(st.system_stats(2), (4, 1));
        st.filter_status = 2;
        assert_eq!(st.visible(), vec![0, 22]);
        st.filter_status = 1;
        assert_eq!(st.visible(), vec![1]);
        // invalid ids/statuses are ignored (statuses[0] must stay 2)
        st.set_status(99, 2);
        st.set_status(1, 7);
        assert_eq!(st.statuses[0], 2);
    }

    #[test]
    fn serialize_roundtrip_preserves_state() {
        let mut st = State::new();
        st.set_status(3, 2);
        st.set_status(11, 1);
        st.set_note(3, "ملاحظة\tمع جدول\nوسهم \\ خلفي".into());
        st.set_note(20, "أولوية عالية!".into());
        let encoded = st.serialize();
        assert!(encoded.starts_with("v3\n"));
        let restored = State::deserialize(&encoded);
        assert_eq!(restored.statuses, st.statuses);
        assert_eq!(restored.notes, st.notes);
        // garbage input falls back to defaults
        let junk = State::deserialize("not-a-state");
        assert_eq!(junk.statuses, vec![0; 23]);
        let partial = State::deserialize("v3\n999\t2\tghost");
        assert_eq!(partial.statuses, vec![0; 23]);
    }
}
