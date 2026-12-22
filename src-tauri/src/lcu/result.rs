//! Pure matchers that find a recorded match in the client's data. Twin of `src/main/lcu/result.ts`.
//!
//! The Live Client API has no match id, so matches are recognized by time, length and team. When in doubt the
//! answer is `None`: no result is better than a wrong one.

use serde_json::Value;

use crate::jsfmt::ms_from_iso;

#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedResult {
    /// "Win" or "Lose"
    pub result: &'static str,
    /// `ResultSource`
    pub source: &'static str,
    /// The client's game id, or null
    pub game_id: Value,
}

/// Recorded length against the client's: the recording ends ~20 s early when the API goes down, plus the
/// end screen.
const DURATION_TOLERANCE_SEC: f64 = 240.0;
/// Loading screen between the creation of the game and the start of the recording
const CREATION_BEFORE_MS: f64 = 10.0 * 60_000.0;
const CREATION_AFTER_MS: f64 = 2.0 * 60_000.0;
/// The end-of-game block only means something right after the match
pub const EOG_FRESH_MS: f64 = 15.0 * 60_000.0;

fn number(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

/// `Date.parse(rec[key])`; NaN makes every comparison false, as in TypeScript.
pub fn time_of(rec: &Value, key: &str) -> f64 {
    rec.get(key).and_then(Value::as_str).and_then(ms_from_iso).unwrap_or(f64::NAN)
}

/// Full length of the recorded match (s), including the game clock at the start of the recording.
pub fn expected_game_length_sec(rec: &Value) -> f64 {
    number(rec, "durationSec").unwrap_or(f64::NAN) + number(rec, "gameTimeAtStart").unwrap_or(0.0)
}

/// When the game clock was 0 (epoch ms). The game was created a little before that.
pub fn expected_game_start_ms(rec: &Value) -> f64 {
    time_of(rec, "startedAt") - number(rec, "gameTimeAtStart").unwrap_or(0.0) * 1000.0
}

fn my_team(rec: &Value) -> Option<f64> {
    match rec.get("game")?.get("team")?.as_str()?.to_uppercase().as_str() {
        "ORDER" => Some(100.0),
        "CHAOS" => Some(200.0),
        _ => None,
    }
}

/// An unknown team on either side does not rule a match out.
fn team_matches(rec: &Value, team_id: Option<f64>) -> bool {
    match (my_team(rec), team_id) {
        (Some(mine), Some(theirs)) => mine == theirs,
        _ => true,
    }
}

fn duration_matches(rec: &Value, length: Option<f64>) -> bool {
    let Some(length) = length else { return false };
    let sec = if length > 36_000.0 { length / 1000.0 } else { length }; // sometimes milliseconds
    (sec - expected_game_length_sec(rec)).abs() <= DURATION_TOLERANCE_SEC
}

fn resolved(win: bool, source: &'static str, game: &Value) -> ResolvedResult {
    ResolvedResult {
        result: if win { "Win" } else { "Lose" },
        source,
        game_id: game.get("gameId").filter(|v| v.is_number()).cloned().unwrap_or(Value::Null),
    }
}

/// `/lol-end-of-game/v1/eog-stats-block`: the block behind the end screen. Its length must match the record
/// (without a length, the record must have ended within the last 15 minutes) and so must the team.
pub fn result_from_eog(raw: &Value, rec: &Value, now: f64) -> Option<ResolvedResult> {
    let me = raw.get("localPlayer").filter(|v| v.is_object())?;
    let team_id = number(me, "teamId");
    if !team_matches(rec, team_id) {
        return None;
    }
    if raw.get("gameLength").is_some() {
        if !duration_matches(rec, number(raw, "gameLength")) {
            return None;
        }
    } else if now - time_of(rec, "endedAt") > EOG_FRESH_MS {
        return None;
    }
    let team = raw.get("teams").and_then(Value::as_array).and_then(|teams| teams.iter().find(|t| number(t, "teamId") == team_id));
    let win = team
        .and_then(|t| t.get("isWinningTeam"))
        .and_then(Value::as_bool)
        .or_else(|| me.get("stats").and_then(|s| number(s, "WIN")).map(|w| w == 1.0))?;
    Some(resolved(win, "lcu-eog", raw))
}

/// `/lol-match-history/v1/products/lol/current-summoner/matches`: the last matches. One fits when it was
/// created shortly before the recording started and has the same length. The list normally holds only the
/// current player as participant; with more of them, the one in the recorded team counts.
pub fn result_from_history(raw: &Value, rec: &Value) -> Option<ResolvedResult> {
    let start = expected_game_start_ms(rec);
    let games = raw.get("games")?;
    let games = games.as_array().or_else(|| games.get("games").and_then(Value::as_array))?;
    games.iter().find_map(|g| {
        let delta = start - number(g, "gameCreation")?; // positive: created before the recording
        if !(-CREATION_AFTER_MS..=CREATION_BEFORE_MS).contains(&delta) || !duration_matches(rec, number(g, "gameDuration")) {
            return None;
        }
        let participants = g.get("participants").and_then(Value::as_array).map_or(&[][..], Vec::as_slice);
        let me = match participants {
            [only] => only,
            many => {
                let mine = my_team(rec)?;
                many.iter().find(|p| number(p, "teamId") == Some(mine))?
            }
        };
        if !team_matches(rec, number(me, "teamId")) {
            return None;
        }
        let win = me.get("stats")?.get("win")?.as_bool()?;
        Some(resolved(win, "lcu-history", g))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The recording started at 23:47:50 with the game clock at 12 s and ran for 1406 s.
    fn rec() -> Value {
        json!({
            "startedAt": "2026-11-03T23:47:50.027Z",
            "endedAt": "2026-11-04T00:11:16.027Z",
            "durationSec": 1406,
            "gameTimeAtStart": 12,
            "game": { "team": "CHAOS", "result": null }
        })
    }

    fn start_ms() -> f64 {
        ms_from_iso("2026-11-03T23:47:50.027Z").unwrap() - 12_000.0
    }

    fn end_ms() -> f64 {
        ms_from_iso("2026-11-04T00:11:16.027Z").unwrap()
    }

    /// `{ ...base, ...over }`; a null in `over` removes the key.
    fn with(mut base: Value, over: Value) -> Value {
        for (k, v) in over.as_object().unwrap() {
            if v.is_null() {
                base.as_object_mut().unwrap().remove(k);
            } else {
                base[k] = v.clone();
            }
        }
        base
    }

    fn eog(over: Value) -> Value {
        let base = json!({
            "gameId": 777,
            "gameLength": 1425,
            "localPlayer": { "teamId": 200 },
            "teams": [{ "teamId": 100, "isWinningTeam": true }, { "teamId": 200, "isWinningTeam": false }]
        });
        with(base, over)
    }

    fn game(over: Value) -> Value {
        let base = json!({
            "gameId": 555,
            "gameCreation": start_ms() - 70_000.0,
            "gameDuration": 1430,
            "participants": [{ "teamId": 200, "stats": { "win": true } }]
        });
        with(base, over)
    }

    fn hist(games: &[Value]) -> Value {
        json!({ "games": { "games": games } })
    }

    fn result(r: Option<ResolvedResult>) -> Option<&'static str> {
        r.map(|r| r.result)
    }

    #[test]
    fn full_length_is_recorded_length_plus_clock_at_start() {
        assert_eq!(expected_game_length_sec(&rec()), 1418.0);
        assert_eq!(expected_game_start_ms(&rec()), start_ms());
    }

    #[test]
    fn eog_gives_the_result_of_my_team_when_team_and_length_match() {
        assert_eq!(
            result_from_eog(&eog(json!({})), &rec(), end_ms() + 30_000.0),
            Some(ResolvedResult { result: "Lose", source: "lcu-eog", game_id: json!(777) })
        );
        assert_eq!(result(result_from_eog(&eog(json!({ "teams": [{ "teamId": 200, "isWinningTeam": true }] })), &rec(), end_ms())), Some("Win"));
    }

    #[test]
    fn eog_with_another_team_or_length_is_none() {
        assert_eq!(result_from_eog(&eog(json!({ "localPlayer": { "teamId": 100 } })), &rec(), end_ms()), None);
        assert_eq!(result_from_eog(&eog(json!({ "gameLength": 900 })), &rec(), end_ms()), None);
    }

    #[test]
    fn eog_without_a_length_needs_a_fresh_record_and_without_a_result_is_none() {
        let no_len = eog(json!({ "gameLength": null }));
        assert_eq!(result(result_from_eog(&no_len, &rec(), end_ms() + 60_000.0)), Some("Lose"));
        assert_eq!(result_from_eog(&no_len, &rec(), end_ms() + 20.0 * 60_000.0), None);
        assert_eq!(result_from_eog(&eog(json!({ "teams": [] })), &rec(), end_ms()), None);
        let stats = eog(json!({ "teams": [], "localPlayer": { "teamId": 200, "stats": { "WIN": 1 } } }));
        assert_eq!(result(result_from_eog(&stats, &rec(), end_ms())), Some("Win"));
        assert_eq!(result_from_eog(&Value::Null, &rec(), end_ms()), None);
        assert_eq!(result_from_eog(&json!({ "gameLength": 1418 }), &rec(), end_ms()), None);
    }

    #[test]
    fn eog_matches_a_record_with_an_unknown_team_by_length() {
        let r = with(rec(), json!({ "game": { "team": "" } }));
        assert_eq!(result(result_from_eog(&eog(json!({})), &r, end_ms())), Some("Lose"));
    }

    #[test]
    fn history_gives_the_match_with_the_right_time_and_length() {
        assert_eq!(
            result_from_history(&hist(&[game(json!({}))]), &rec()),
            Some(ResolvedResult { result: "Win", source: "lcu-history", game_id: json!(555) })
        );
    }

    #[test]
    fn history_skips_other_days_and_lengths() {
        let old = game(json!({ "gameId": 1, "gameCreation": start_ms() - 3.0 * 3_600_000.0, "participants": [{ "teamId": 200, "stats": { "win": false } }] }));
        let wrong_len = game(json!({ "gameId": 2, "gameDuration": 600 }));
        let found = result_from_history(&hist(&[old.clone(), wrong_len.clone(), game(json!({}))]), &rec());
        assert_eq!(found.map(|r| r.game_id), Some(json!(555)));
        assert_eq!(result_from_history(&hist(&[old, wrong_len]), &rec()), None);
    }

    #[test]
    fn history_game_created_long_after_the_recording_does_not_match() {
        assert_eq!(result_from_history(&hist(&[game(json!({ "gameCreation": start_ms() + 5.0 * 60_000.0 }))]), &rec()), None);
    }

    #[test]
    fn history_length_in_milliseconds_is_converted() {
        assert_eq!(result(result_from_history(&hist(&[game(json!({ "gameDuration": 1_430_000 }))]), &rec())), Some("Win"));
    }

    #[test]
    fn history_with_many_participants_uses_my_team() {
        let multi = game(json!({ "participants": [{ "teamId": 100, "stats": { "win": false } }, { "teamId": 200, "stats": { "win": true } }] }));
        assert_eq!(result(result_from_history(&hist(&[multi]), &rec())), Some("Win"));
        let other = game(json!({ "participants": [{ "teamId": 100, "stats": { "win": false } }] }));
        assert_eq!(result_from_history(&hist(&[other]), &rec()), None);
    }

    #[test]
    fn history_as_a_flat_array_and_empty_or_broken_bodies() {
        assert_eq!(result(result_from_history(&json!({ "games": [game(json!({}))] }), &rec())), Some("Win"));
        assert_eq!(result_from_history(&Value::Null, &rec()), None);
        assert_eq!(result_from_history(&json!({ "games": {} }), &rec()), None);
        assert_eq!(result_from_history(&hist(&[game(json!({ "participants": [{ "teamId": 200 }] }))]), &rec()), None);
    }
}
