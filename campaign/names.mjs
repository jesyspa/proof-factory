// @ts-check
// Which inputs of a job show their names on the board: those the job declares
// in `showNames`, and those the statement refers to again, as in `h : Even n`.

/** @param {string} statement @returns {string[]} The names its explicit binders give. */
export function inputNames(statement) {
  return [...statement.matchAll(/\(([^():]+):/g)].flatMap(([, names]) => names.trim().split(/\s+/));
}

/** @param {string} name @returns {RegExp} */
const word = (name) => new RegExp(String.raw`(?<![\w'])${name}(?![\w'])`, 'gu');

/** @param {string} statement @param {readonly string[] | undefined} declared @returns {Set<string>} */
export function shownNames(statement, declared) {
  return new Set(inputNames(statement).filter((name) => declared?.includes(name) || (statement.match(word(name))?.length ?? 0) > 1));
}

/** The inputs whose names text uses although the board does not show them. @param {string} statement @param {readonly string[] | undefined} declared @param {string} text */
export function hiddenMentions(statement, declared, text) {
  const shown = shownNames(statement, declared);
  return inputNames(statement).filter((name) => !shown.has(name) && name !== 'a' && word(name).test(text));
}
