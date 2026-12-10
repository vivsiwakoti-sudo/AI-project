import { test } from "node:test";
import assert from "node:assert/strict";
import { FIGHTER_CLASSES } from "./fighterDefinitions.js";
import { VICTORY_QUOTES, pickVictoryQuote } from "./victoryQuotes.js";

test("every fighter class has five victory quotes", () => {
  for (const name of Object.keys(FIGHTER_CLASSES)) {
    assert.equal(VICTORY_QUOTES[name]?.length, 5, `${name} should have five quotes`);
  }
});

test("the picker returns one of the winner's own quotes, including at the ends of the range", () => {
  const lines = VICTORY_QUOTES["Ice Sword"];
  assert.equal(pickVictoryQuote("Ice Sword", () => 0), lines[0]);
  assert.equal(pickVictoryQuote("Ice Sword", () => 0.9999999), lines[4]);
  assert.equal(pickVictoryQuote("Unknown Class", () => 0.5), "Victory is mine.");
});
