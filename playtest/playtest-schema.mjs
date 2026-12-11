// The `campaign` field of a record keeps each campaign's records apart. Feedback from the draft campaign, which became the main one, is still accepted.
export const recordedCampaigns = ['main', 'draft'];

export const attemptCounters = [
  'zoneResizes', 'tidyPresses', 'fitFloorPresses', 'zoomChanges', 'canvasLevelSwitches',
  'openBlockToggles', 'allLevelsToggles', 'undos', 'deletes', 'hintPresses',
];

// What a Hint press did: showed the next step, previewed it, applied it, or showed only the floor output or socket.
export const hintActions = ['highlight', 'preview', 'apply', 'output'];

// Problem labels can contain player names and inferred terms. Persist only these codes.
export const problemCodes = [
  'floor-unfinished', 'other-floor-unfinished', 'other-floor-invalid', 'statement-not-proved',
  'unlisted-sockets', 'wire-socket', 'required-wire', 'match-wire-output', 'match-wire-inputs', 'match-wire-scrutinee',
  'type-mismatch', 'inferred-mismatch', 'scope', 'cycle', 'source-error',
  'socket-already-wired', 'blueprint-capped', 'abstract-inputs-first', 'missing-block',
  'missing-input', 'missing-source', 'invalid-scrutinee', 'missing-arm', 'match-no-arms', 'other-diagnostic',
];

export const chapterRatings = ['easy', 'about-right', 'hard'];

// Feedback annotations are { x, y, width, height, comment } in screenshot pixels.
// A box's displayed number is its one-based index in the annotations array.
export const maxFeedbackBoxes = 50;
export const maxBoxCommentLength = 2048;

// A feedback floor can be nearly as large as a whole submission, and drawing it
// costs more than storing it. Larger ones are neither imported nor drawn; the
// campaign's own boards are under 16 KiB.
export const maxBoardBytes = 256 * 1024;

export const hasBoxComment = (boxes = []) => boxes.some(({ comment }) => comment.trim());

export function diagnosticCode(text) {
  if (text.startsWith('Expected ') && text.includes(', got ')) return 'type-mismatch';
  if (text.startsWith('Inferred ') && text.includes(', but the pipe carries ')) return 'inferred-mismatch';
  if (text.includes(' is not visible in ') || (text.startsWith('Move ') && text.includes(' from '))) return 'scope';
  if (text.startsWith('Pipe a proof or value into the Match')) return 'match-wire-scrutinee';
  if (text.startsWith('Source has an error: ')) return 'source-error';
  if (text.startsWith('Pipe the inputs that ')) return 'abstract-inputs-first';
  if (text.startsWith('Cannot match on a value of type ')) return 'invalid-scrutinee';
  if (text.startsWith('Missing arm for ')) return 'missing-arm';
  if (text.startsWith('Match has no arms: ')) return 'match-no-arms';
  const fixed = {
    'Pipe cycle': 'cycle', 'These pipes run in a loop': 'cycle',
    'Input already piped': 'socket-already-wired', 'This input already has a pipe': 'socket-already-wired',
    'This input belongs to the function': 'blueprint-capped', 'This input belongs to the function': 'blueprint-capped', 'Missing block': 'missing-block',
    'Missing input': 'missing-input', 'This zone has an input with no pipe': 'missing-input', 'Source block is gone': 'missing-source',
  };
  return Object.hasOwn(fixed, text) ? fixed[text] : 'other-diagnostic';
}
