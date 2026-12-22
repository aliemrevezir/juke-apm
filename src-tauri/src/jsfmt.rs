//! Small helpers that make Rust output byte-compatible with what the TypeScript code writes:
//! numbers as `JSON.stringify` prints them, `Math.round`, and `Date.prototype.toISOString`.

use serde_json::{Map, Number, Value};
use std::time::{SystemTime, UNIX_EPOCH};

/// A number as `JSON.stringify` would write it: integral values without a fraction (`60`, not `60.0`),
/// `-0` as `0`, and non-finite values as `null`.
pub fn num(x: f64) -> Value {
    if !x.is_finite() {
        return Value::Null;
    }
    if x.fract() == 0.0 && x.abs() < 9_007_199_254_740_992.0 {
        return Value::from(x as i64);
    }
    Number::from_f64(x).map(Value::Number).unwrap_or(Value::Null)
}

/// `Math.round`: halves round towards +∞ (unlike `f64::round`, which rounds them away from zero).
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

pub fn round1(n: f64) -> f64 {
    js_round(n * 10.0) / 10.0
}

pub fn round2(n: f64) -> f64 {
    js_round(n * 100.0) / 100.0
}

/// `Date.now()`
pub fn now_ms() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

/// `new Date(ms).toISOString()`, e.g. `2026-12-19T00:12:11.428Z`.
pub fn iso_from_ms(ms: f64) -> String {
    let ms = ms.floor() as i64;
    let (secs, millis) = (ms.div_euclid(1000), ms.rem_euclid(1000));
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z", rem / 3600, (rem % 3600) / 60, rem % 60)
}

/// `Date.parse` for the one format the app writes (`toISOString`, with or without the milliseconds).
/// `None` stands for `NaN`.
pub fn ms_from_iso(s: &str) -> Option<f64> {
    let (date, time) = s.strip_suffix('Z')?.split_once('T')?;
    let mut d = date.splitn(3, '-').map(|p| p.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, millis) = match time.split_once('.') {
        Some((hms, frac)) if frac.len() == 3 => (hms, frac.parse::<i64>().ok()?),
        Some(_) => return None,
        None => (time, 0),
    };
    let mut t = hms.splitn(3, ':').map(|p| p.parse::<i64>().ok());
    let (h, min, sec) = (t.next()??, t.next()??, t.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) || !(0..24).contains(&h) || !(0..60).contains(&min) || !(0..60).contains(&sec) {
        return None;
    }
    Some(((days_from_civil(y, m, day) * 86_400 + h * 3600 + min * 60 + sec) * 1000 + millis) as f64)
}

/// Inverse of `civil_from_days`.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// Days since 1970-01-01 → (year, month, day). Howard Hinnant's algorithm.
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// A JSON number as a template literal would print it (`${n}`), for strings such as the KDA.
pub fn js_number_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Number(n)) => match n.as_f64() {
            Some(f) => match num(f) {
                Value::Number(n) => n.to_string(),
                _ => "NaN".into(),
            },
            None => n.to_string(),
        },
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(_) => "[object Object]".into(),
    }
}

/// A key JavaScript treats as an array index ("0", "42"). Objects list those first, in ascending order,
/// before every other key, whatever the insertion order was.
pub fn array_index(k: &str) -> Option<u32> {
    if k == "0" {
        return Some(0);
    }
    if k.is_empty() || k.starts_with('0') || !k.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    k.parse::<u32>().ok().filter(|&n| n < u32::MAX)
}

/// The same object with its keys in JavaScript property order (see `array_index`), so that
/// `serde_json::to_string` writes what `JSON.stringify` writes.
pub fn js_key_order(map: &Map<String, Value>) -> Map<String, Value> {
    let mut idx: Vec<_> = map.iter().filter_map(|(k, v)| array_index(k).map(|n| (n, k, v))).collect();
    idx.sort_by_key(|(n, _, _)| *n);
    let mut out = Map::new();
    for (_, k, v) in idx {
        out.insert(k.clone(), v.clone());
    }
    for (k, v) in map.iter().filter(|(k, _)| array_index(k).is_none()) {
        out.insert(k.clone(), v.clone());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_print_like_json_stringify() {
        assert_eq!(num(60.0).to_string(), "60");
        assert_eq!(num(-0.0).to_string(), "0");
        assert_eq!(num(12.3).to_string(), "12.3");
        assert_eq!(num(0.1 + 0.2).to_string(), "0.30000000000000004");
        assert_eq!(num(f64::NAN), Value::Null);
    }

    #[test]
    fn rounds_like_math_round() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-2.5), -2.0);
        assert_eq!(js_round(0.499_999_999_999_999_94), 0.0);
        assert_eq!(round1(1.25), 1.3);
        assert_eq!(round2(0.125), 0.13);
    }

    #[test]
    fn formats_iso_dates() {
        assert_eq!(iso_from_ms(0.0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso_from_ms(1_797_640_331_428.0), "2026-12-19T00:32:11.428Z");
        assert_eq!(civil_from_days(19_723), (2024, 1, 1));
    }

    #[test]
    fn parses_iso_dates() {
        for ms in [0.0, 1_797_640_331_428.0, 951_782_400_000.0, 1_835_308_799_999.0, -1.0] {
            assert_eq!(ms_from_iso(&iso_from_ms(ms)), Some(ms));
        }
        assert_eq!(ms_from_iso("1970-01-01T00:00:01Z"), Some(1000.0));
        for bad in ["", "2026-12-19", "2026-13-19T00:00:00.000Z", "2026-12-19T00:00:00.000", "yesterday"] {
            assert_eq!(ms_from_iso(bad), None, "{bad}");
        }
    }

    #[test]
    fn orders_keys_like_javascript() {
        let m: Map<String, Value> = serde_json::from_str(r#"{"E":1,"4":2,"Q":3,"1":4,"01":5}"#).unwrap();
        let keys: Vec<_> = js_key_order(&m).keys().cloned().collect();
        assert_eq!(keys, ["1", "4", "E", "Q", "01"]);
        assert_eq!(array_index("10"), Some(10));
        assert_eq!(array_index("F1"), None);
    }

    #[test]
    fn prints_numbers_in_templates() {
        assert_eq!(js_number_string(Some(&json!(3))), "3");
        assert_eq!(js_number_string(Some(&json!(3.0))), "3");
        assert_eq!(js_number_string(Some(&json!(1.5))), "1.5");
        assert_eq!(js_number_string(None), "undefined");
    }
}
