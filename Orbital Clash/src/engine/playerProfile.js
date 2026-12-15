import { createClient } from "@supabase/supabase-js";

// One row per browser. The id is generated once and kept in localStorage, so
// entering a new name updates the same row instead of adding another.
const PLAYER_KEY = "orbital-clash-player";
const TABLE = "players";
export const MAX_NAME_LENGTH = 20;

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const supabase = url && publishableKey ? createClient(url, publishableKey) : null;

function hasStorage() {
  return typeof window !== "undefined" && !!window.localStorage;
}

export function getStoredPlayer() {
  if (!hasStorage()) return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PLAYER_KEY) || "null");
    return parsed && typeof parsed.id === "string" && typeof parsed.name === "string" ? parsed : null;
  } catch {
    return null;
  }
}

// Writes the name to Supabase first and only keeps it locally once that succeeds,
// so a player is never prompted again while their name is missing from the table.
// Throws when Supabase rejects the write, so the caller can ask the player to retry.
export async function savePlayerName(rawName) {
  const name = rawName.trim().slice(0, MAX_NAME_LENGTH);
  const id = getStoredPlayer()?.id ?? crypto.randomUUID();

  if (supabase) {
    const { error } = await supabase
      .from(TABLE)
      .upsert({ id, name, updated_at: new Date().toISOString() });
    if (error) throw error;
  } else {
    console.warn("Supabase is not configured (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY); saving the name on this device only.");
  }

  const player = { id, name };
  if (hasStorage()) window.localStorage.setItem(PLAYER_KEY, JSON.stringify(player));
  return player;
}

// Counts one visit per player each time the page loads. The guard stops a rename
// or React's double-mounted effect in development from counting the same load twice.
const countedThisLoad = new Set();

export async function recordVisit(playerId) {
  if (!supabase || !playerId || countedThisLoad.has(playerId)) return;
  countedThisLoad.add(playerId);
  const { error } = await supabase.rpc("record_visit", { player_id: playerId });
  if (error) console.warn("Could not record visit:", error.message);
}

// Every saved player, most recently active first. Throws when Supabase rejects the read.
export async function loadPlayers() {
  if (!supabase) throw new Error("Supabase is not configured");
  const { data, error } = await supabase
    .from(TABLE)
    .select("id, name, plays, last_active_at")
    .order("last_active_at", { ascending: false });
  if (error) throw error;
  return data;
}
