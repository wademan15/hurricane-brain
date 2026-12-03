//! Generic access to engine frames by field name, so frame kinds and fields that the engine adds
//! later are picked up without a code change. A field that is absent reads as
//! `Err("engine does not output <field> yet")`; a field that is present but null reads as `None`.

use serde_json::Value;

pub fn kind(f: &Value) -> &str {
    f.get("kind").and_then(Value::as_str).unwrap_or("")
}

pub fn t(f: &Value) -> f64 {
    f.get("t").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

/// Follow a dotted path (`a.b.c`; a numeric segment indexes an array).
pub fn get<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    let mut cur = v;
    for seg in path.split('.') {
        cur = match cur {
            Value::Object(m) => m.get(seg)?,
            Value::Array(a) => a.get(seg.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(cur)
}

/// A number, or the `v` of a measured value `{v, se, why}`. None for null or non-numeric.
pub fn measured(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::Object(m) => m.get("v").and_then(Value::as_f64),
        Value::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
        _ => None,
    }
}

pub fn absent(field: &str) -> String {
    format!("engine does not output {field} yet")
}

/// Frames of one kind.
pub fn of_kind<'a>(frames: &'a [Value], k: &str) -> Vec<&'a Value> {
    frames.iter().filter(|f| kind(f) == k).collect()
}

/// Frames of one kind inside [t0, t1).
pub fn in_range<'a>(frames: &'a [Value], k: &str, t0: f64, t1: f64) -> Vec<&'a Value> {
    frames.iter().filter(|f| kind(f) == k && t(f) >= t0 && t(f) < t1).collect()
}

/// Values of `path` across `frames`. Err when no frame has the field at all.
pub fn series(frames: &[&Value], kind_name: &str, path: &str) -> Result<Vec<Option<f64>>, String> {
    if frames.is_empty() {
        return Err(format!("no {kind_name} frames in range"));
    }
    if !frames.iter().any(|f| get(f, path).is_some()) {
        return Err(absent(&format!("{kind_name}.{path}")));
    }
    Ok(frames.iter().map(|f| get(f, path).and_then(measured)).collect())
}

/// Every numeric leaf under `v`, as (dotted path, value); a measured `{v,..}` counts as one leaf.
/// Arrays are entered with their index.
pub fn leaves(v: &Value, prefix: &str, out: &mut Vec<(String, Option<f64>)>) {
    match v {
        Value::Object(m) if m.contains_key("v") && m.contains_key("why") => out.push((prefix.to_string(), measured(v))),
        Value::Object(m) => {
            for (k, x) in m {
                let p = if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") };
                leaves(x, &p, out);
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                leaves(x, &format!("{prefix}.{i}"), out);
            }
        }
        Value::Number(n) => out.push((prefix.to_string(), n.as_f64())),
        Value::Bool(b) => out.push((prefix.to_string(), Some(if *b { 1.0 } else { 0.0 }))),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn link_sources_take_heart_and_wrapped_link_frames() {
        let fr = vec![
            json!({"kind":"link","t":2.0,"mayer":{"v":0.4}}),
            json!({"kind":"heart_link","t":2.0,"link":{"kind":"link","t":2.0,"mayer":{"v":0.4}}}),
            json!({"kind":"heart","t":1.0}),
            json!({"kind":"slow","t":1.5}),
        ];
        let v = link_sources(&fr);
        assert_eq!(v.len(), 2);
        assert_eq!(t(v[0]), 1.0);
        assert_eq!(get(v[1], "link.mayer").and_then(measured), Some(0.4));
    }

    #[test]
    fn paths_and_measured() {
        let f = json!({"kind":"slow","t":1.0,"a":{"b":[{"v":2.5,"why":"ok"},{"v":null,"why":"weak"}]}});
        assert_eq!(get(&f, "a.b.0").and_then(measured), Some(2.5));
        assert_eq!(get(&f, "a.b.1").and_then(measured), None);
        assert!(get(&f, "a.c").is_none());
        let fr = [&f];
        assert!(series(&fr, "slow", "zzz").unwrap_err().contains("does not output slow.zzz"));
        let mut l = Vec::new();
        leaves(&f["a"], "a", &mut l);
        assert_eq!(l, vec![("a.b.0".to_string(), Some(2.5)), ("a.b.1".to_string(), None)]);
    }
}

/// Frames that can carry the brain-heart `link` block: heart frames (a `link` field) and the
/// wrapped top-level link frames (kind `heart_link`, see replay.rs). Time order is kept per kind.
pub fn link_sources(frames: &[Value]) -> Vec<&Value> {
    let mut v: Vec<&Value> = frames.iter().filter(|f| matches!(kind(f), "heart" | "heart_link")).collect();
    v.sort_by(|a, b| t(a).total_cmp(&t(b)));
    v
}
