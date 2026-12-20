//! HTML/JSON rendering for the study tracker.
//!
//! Every dynamic piece of markup (topic rows, progress summary) and every
//! numeric payload (hero stats, Excel export data) is produced here, in Rust.

use crate::model::{State, STATUS_LABELS, SYSTEMS, TOPICS};

pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn pct(done: u32, total: u32) -> u32 {
    if total == 0 {
        0
    } else {
        ((done as f64 / total as f64) * 100.0).round() as u32
    }
}

/// The visible topic rows (already filtered), as one HTML fragment.
pub fn rows(state: &State) -> String {
    let visible = state.visible();
    if visible.is_empty() {
        return "<div class=\"empty-state\"><span class=\"big\">🔍</span>لا توجد نتائج مطابقة للتصفية الحالية</div>"
            .to_string();
    }
    let mut out = String::new();
    for (pos, &i) in visible.iter().enumerate() {
        let t = &TOPICS[i];
        let status = state.statuses[i] as usize;
        let sys_cls = match t.system {
            0 => "cardio",
            1 => "pulm",
            _ => "hema",
        };
        let st_cls = match status {
            0 => "st-todo",
            1 => "st-doing",
            _ => "st-done",
        };
        let row_extra = match status {
            0 => "",
            1 => " is-doing",
            _ => " is-done",
        };
        let delay = (pos * 18).min(300);

        out.push_str(&format!(
            "<div class=\"row sys-{}{}\" data-id=\"{}\" data-topic=\"{}\" style=\"animation-delay:{}ms\">",
            sys_cls,
            row_extra,
            t.id,
            escape_html(t.name),
            delay
        ));
        out.push_str(&format!(
            "<span class=\"num\">{}</span><span class=\"order\">#{}</span>",
            t.id, t.order
        ));
        out.push_str(&format!(
            "<span class=\"topic\"><span class=\"sys-badge badge-{}\">{}</span><br>{}</span>",
            sys_cls,
            escape_html(SYSTEMS[t.system as usize]),
            escape_html(t.name)
        ));
        out.push_str(&format!(
            "<span class=\"status-cell\"><select class=\"status-select {}\" aria-label=\"حالة الموضوع\">",
            st_cls
        ));
        for (j, label) in STATUS_LABELS.iter().enumerate() {
            let sel = if j == status { " selected" } else { "" };
            out.push_str(&format!("<option value=\"{}\"{}>{}</option>", j, sel, label));
        }
        out.push_str("</select></span>");
        out.push_str(&format!(
            "<span class=\"day\"><span class=\"day-badge\">اليوم {}</span></span>",
            t.day
        ));
        out.push_str(&format!(
            "<span class=\"notes\"><input class=\"notes-input\" type=\"text\" value=\"{}\" placeholder=\"أضف ملاحظة…\" maxlength=\"200\"></span>",
            escape_html(&state.notes[i])
        ));
        out.push_str("</div>");
    }
    out
}

fn sum_row(name: &str, cls: &str, dot: &str, total: u32, done: u32, is_total: bool) -> String {
    let remaining = total - done;
    let p = pct(done, total);
    let row_cls = if is_total { "sum-row total" } else { "sum-row" };
    format!(
        "<div class=\"{}\" role=\"row\"><span class=\"sum-name\"><span class=\"dot\" style=\"background:{}\"></span>{}</span><span class=\"cell-c\">{}</span><span class=\"cell-c\" style=\"color:var(--done-fg)\">{}</span><span class=\"cell-c\" style=\"color:var(--todo-fg)\">{}</span><span class=\"sum-bar-wrap\"><span class=\"sum-bar\"><i class=\"bar-{}\" style=\"width:{}%\"></i></span><span class=\"sum-pct\">{}%</span></span></div>",
        row_cls, dot, escape_html(name), total, done, remaining, cls, p, p
    )
}

/// Per-system progress table (+ totals row), as one HTML fragment.
pub fn summary(state: &State) -> String {
    let mut out = String::from(
        "<div class=\"sum-row head\" role=\"row\"><span>القسم</span><span class=\"cell-c\">إجمالي المواضيع</span><span class=\"cell-c\">مكتمل</span><span class=\"cell-c\">المتبقي</span><span>نسبة الإنجاز</span></div>",
    );
    let mut grand_total = 0u32;
    let mut grand_done = 0u32;
    for (s, name) in SYSTEMS.iter().enumerate() {
        let (total, done) = state.system_stats(s);
        grand_total += total;
        grand_done += done;
        let cls = match s {
            0 => "cardio",
            1 => "pulm",
            _ => "hema",
        };
        let dot = match s {
            0 => "var(--cardio)",
            1 => "var(--pulm)",
            _ => "var(--hema)",
        };
        out.push_str(&sum_row(name, cls, dot, total, done, false));
    }
    out.push_str(&sum_row(
        "الإجمالي",
        "total",
        "var(--primary)",
        grand_total,
        grand_done,
        true,
    ));
    out
}

/// Hero counters + ring percentage, as JSON.
pub fn stats_json(state: &State) -> String {
    let (total, done) = state.overall();
    let doing = state.doing();
    let todo = total - done - doing;
    format!(
        "{{\"total\":{},\"done\":{},\"doing\":{},\"todo\":{},\"pct\":{}}}",
        total,
        done,
        doing,
        todo,
        pct(done, total)
    )
}

/// Everything the SheetJS export needs, as JSON:
/// `{ "rows": [[...], ...], "summary": [[name, total, done, remaining], ...] }`
pub fn export_json(state: &State) -> String {
    let mut out = String::from("{\"rows\":[");
    for (i, t) in TOPICS.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "[{},\"{}\",{},\"{}\",\"{}\",\"اليوم {}\",\"{}\"]",
            t.id,
            json_escape(SYSTEMS[t.system as usize]),
            t.order,
            json_escape(t.name),
            json_escape(STATUS_LABELS[state.statuses[i] as usize]),
            t.day,
            json_escape(&state.notes[i])
        ));
    }
    out.push_str("],\"summary\":[");
    for (s, name) in SYSTEMS.iter().enumerate() {
        if s > 0 {
            out.push(',');
        }
        let (total, done) = state.system_stats(s);
        out.push_str(&format!(
            "[\"{}\",{},{},{}]",
            json_escape(name),
            total,
            done,
            total - done
        ));
    }
    let (grand_total, grand_done) = state.overall();
    out.push_str(&format!(
        ",[\"الإجمالي\",{},{},{}]}",
        grand_total,
        grand_done,
        grand_total - grand_done
    ));
    out.push('}');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_render_every_topic() {
        let st = State::new();
        let h = rows(&st);
        assert_eq!(h.matches("<div class=\"row ").count(), 23);
        assert!(h.contains("data-id=\"1\""));
        assert!(h.contains("data-id=\"23\""));
        assert!(h.contains("ECG: Basic Consideration"));
        assert!(h.contains("sys-cardio"));
        assert!(h.contains("sys-pulm"));
        assert!(h.contains("sys-hema"));
        assert!(h.contains("st-todo"));
        assert!(h.contains("data-topic=\"Heart Failure\""));
        assert!(h.contains("اليوم 5"));
        assert!(h.contains("selected>لم يبدأ"));
        assert!(h.contains("value=\"2\">مكتمل</option>"));
    }

    #[test]
    fn rows_reflect_status_and_filters() {
        let mut st = State::new();
        st.set_status(1, 2);
        let h = rows(&st);
        assert!(h.contains("is-done"));
        assert!(h.contains("st-done"));
        assert!(h.contains("selected>مكتمل"));
        st.set_status(2, 1);
        let h = rows(&st);
        assert!(h.contains("is-doing"));

        st.filter_day = 5;
        let h = rows(&st);
        assert_eq!(h.matches("<div class=\"row ").count(), 4);

        st.search = "zzz".into();
        let h = rows(&st);
        assert!(h.contains("empty-state"));
        assert!(!h.contains("class=\"row "));
    }

    #[test]
    fn rows_escape_html() {
        let mut st = State::new();
        st.set_note(1, "<script>alert('x') & \"boom\"</script>".into());
        let h = rows(&st);
        assert!(!h.contains("<script>alert"));
        assert!(h.contains("&lt;script&gt;alert(&#39;x&#39;) &amp; &quot;boom&quot;"));
        // attribute value is escaped too
        assert!(h.contains("value=\"&lt;script&gt;"));
    }

    #[test]
    fn summary_rows_and_totals() {
        let st = State::new();
        let h = summary(&st);
        assert_eq!(h.matches("class=\"sum-row\"").count(), 3);
        assert!(h.contains("class=\"sum-row head\""));
        assert!(h.contains("class=\"sum-row total\""));
        assert!(h.contains("bar-cardio"));
        assert!(h.contains("bar-pulm"));
        assert!(h.contains("bar-hema"));
        assert!(h.contains("bar-total"));
        assert!(h.contains("الإجمالي"));
        assert!(h.contains("<span class=\"cell-c\">11</span>"));
        assert!(h.contains("<span class=\"cell-c\">8</span>"));
        assert!(h.contains("<span class=\"cell-c\">4</span>"));
        assert!(h.contains("<span class=\"cell-c\">23</span>"));

        let mut st2 = State::new();
        st2.set_status(1, 2);
        let h2 = summary(&st2);
        assert!(h2.contains("width:9%")); // round(1/11*100) = 9
        assert!(h2.contains(">1<"));
    }

    #[test]
    fn stats_json_shape() {
        let st = State::new();
        assert_eq!(
            stats_json(&st),
            "{\"total\":23,\"done\":0,\"doing\":0,\"todo\":23,\"pct\":0}"
        );
        let mut st2 = State::new();
        st2.set_status(1, 2);
        st2.set_status(2, 1);
        assert_eq!(
            stats_json(&st2),
            "{\"total\":23,\"done\":1,\"doing\":1,\"todo\":21,\"pct\":4}"
        );
    }

    #[test]
    fn export_json_shape() {
        let mut st = State::new();
        st.set_status(1, 2);
        st.set_note(1, "ملاحظة \"خاصة\"");
        let j = export_json(&st);
        assert!(j.starts_with("{\"rows\":["));
        assert!(j.ends_with("]}"));
        assert_eq!(j.matches("\"اليوم ").count(), 23);
        assert!(j.contains("\"summary\":["));
        assert!(j.contains(
            "[1,\"Cardiology & HTN\",1,\"ECG: Basic Consideration\",\"مكتمل\",\"اليوم 1\",\"ملاحظة \\\"خاصة\\\"\"]"
        ));
        assert!(j.contains("[\"Pulmonary\",8,0,8]"));
        assert!(j.contains("[\"الإجمالي\",23,1,22]"));
        // crude structural check: balanced braces
        assert_eq!(j.matches('{').count(), j.matches('}').count());
    }

    #[test]
    fn escape_helpers() {
        assert_eq!(escape_html("a&b<c>d\"e'f"), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
        assert_eq!(json_escape("tab\there"), "tab\\there");
        assert_eq!(json_escape("ق"), "ق");
    }
}
