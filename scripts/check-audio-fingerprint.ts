/**
 * Checks that this machine can fingerprint uploaded audio and match two
 * encodings of the same clip, using the app's own code path.
 *
 * Usage: node scripts/check-audio-fingerprint.ts <first-file> <second-file>
 *
 * CI runs it inside the deploy image's base stage (`deploy-image-tools` job),
 * where the Chromaprint `fpcalc` tool must be installed. Exits non-zero when
 * either file gets no fingerprint or the two are less than 90% similar (the
 * threshold `persistTrackAudio` uses for Similar audio).
 */
import { readFile } from "node:fs/promises";
import {
  calculateFingerprintSimilarity,
  generateAudioFingerprint,
} from "../app/utils/audio-file-management.server.ts";

const SIMILAR_AUDIO_THRESHOLD = 0.9;

const files = process.argv.slice(2);
if (files.length !== 2) {
  console.error("Usage: node scripts/check-audio-fingerprint.ts <first-file> <second-file>");
  process.exit(2);
}

const fingerprints: string[] = [];
for (const file of files) {
  const fingerprint = await generateAudioFingerprint(await readFile(file));
  if (!fingerprint) {
    console.error(`No fingerprint for ${file}: is Chromaprint fpcalc installed?`);
    process.exit(1);
  }
  console.log(`${file}: fingerprint of ${fingerprint.length} chars`);
  fingerprints.push(fingerprint);
}

const similarity = calculateFingerprintSimilarity(fingerprints[0]!, fingerprints[1]!);
console.log(`Similarity: ${(similarity * 100).toFixed(1)}%`);
if (similarity < SIMILAR_AUDIO_THRESHOLD) {
  console.error(`Below the ${SIMILAR_AUDIO_THRESHOLD * 100}% Similar audio threshold`);
  process.exit(1);
}
