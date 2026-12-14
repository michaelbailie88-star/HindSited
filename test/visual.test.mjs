import test from "node:test";
import assert from "node:assert/strict";
import { blendScore, scoreVisual } from "../public/rules.js";

const good = { textChars: 900, lowContrastShare: 0, tinyShare: 0, bodySize: 17, lineHeightOkShare: 1, fontSizes: 4, families: 1, familyNames: ["system-ui"], defaultSerif: false, genericOnly: false, defaultLinks: 0, defaultButtons: 0, headings: 4, h1Size: 40, h1Top: 80, sizeRatio: 2.4, strongHues: 2, colourShare: 0.3, images: 4, bgPictures: 1, videos: 0, blurryImages: 0, squashedImages: 0, firstScreenPicShare: 0.4, picturesPerScreen: 1, edgeTouchShare: 0, longestTextBlock: 60, tightSectionShare: 0, hScroll: false, foldWords: 40, foldTargets: 3 };

test("no visual data leaves the score alone", () => {
  assert.equal(blendScore(88, null), 88);
  assert.equal(scoreVisual(null), null);
  assert.equal(scoreVisual({ textChars: 10 }), null);
});
test("blend is 60/40", () => assert.equal(blendScore(100, 100), 100));
test("poor looks cap the overall score", () => {
  assert.ok(blendScore(98, 30) <= 79);
  assert.ok(blendScore(98, 60) <= 89);
  assert.ok(blendScore(98, 90) >= 95);
});
test("a polished page scores high, a rough one low", () => {
  assert.ok(scoreVisual(good).score >= 85);
  const bad = { ...good, lowContrastShare: .9, tinyShare: .9, bodySize: 11, defaultSerif: true, sizeRatio: 1.1, images: 0, bgPictures: 0, firstScreenPicShare: 0, edgeTouchShare: .8 };
  assert.ok(scoreVisual(bad).score <= 45);
  assert.ok(scoreVisual(bad).issues.length >= 4);
});
