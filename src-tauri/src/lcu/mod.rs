//! Fills in the result of a match from the game's client (LCU) when the Live Client API went away before
//! the GameEnd event was seen. Read-only: the only requests are GETs of the end-of-game block and the match
//! history.

pub mod lockfile;
pub mod resolver;
pub mod result;
