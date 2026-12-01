// @ts-check
/** @typedef {import('./terms.mjs').Term} Term */
/** @typedef {import('./terms.mjs').Var} Var */
/** @typedef {import('./terms.mjs').Arm} Arm */
/** @typedef {{ left: Var, right: Var, parent: Scope } | undefined} Scope */

// A variable is either free on both sides or paired at its nearest binder.
/** @param {Var} a @param {Var} b @param {Scope} scope */
function sameVariable(a, b, scope) {
  for (let pair = scope; pair; pair = pair.parent) {
    const left = a === pair.left, right = b === pair.right;
    if (left || right) return left && right;
  }
  return a === b;
}

/** @param {readonly Term[]} a @param {readonly Term[]} b @param {Scope} scope */
function sameTerms(a, b, scope) {
  return a.length === b.length && a.every((t, i) => equal(t, b[i], scope));
}

/** @param {Arm} a @param {Arm} b @param {Scope} scope */
function sameArm(a, b, scope) {
  if (a.ctor !== b.ctor || a.fields.length !== b.fields.length) return false;
  for (const [i, left] of a.fields.entries()) scope = { left, right: b.fields[i], parent: scope };
  return equal(a.body, b.body, scope);
}

/** @param {Term} a @param {Term} b @param {Scope} scope @returns {boolean} */
function equal(a, b, scope) {
  // Shared subtrees under different binders can give the same variable object
  // different meanings. Identity alone proves equality only outside a scope.
  if (!scope && a === b) return true;
  switch (a.tag) {
    case 'var': return b.tag === 'var' && sameVariable(a, b, scope);
    case 'sort': return b.tag === 'sort' && a.level === b.level;
    case 'const': return b.tag === 'const' && a.name === b.name;
    case 'pi': case 'lam': return b.tag === a.tag && equal(a.domain, b.domain, scope) &&
      equal(a.body, b.body, { left: a.v, right: b.v, parent: scope });
    case 'app': return b.tag === 'app' && equal(a.fn, b.fn, scope) && sameTerms(a.args, b.args, scope);
    case 'self': return b.tag === 'self' && sameTerms(a.args, b.args, scope);
    case 'match': return b.tag === 'match' && equal(a.scrutinee, b.scrutinee, scope) &&
      sameTerms(a.indices, b.indices, scope) && equal(a.motive, b.motive, scope) &&
      a.arms.length === b.arms.length && a.arms.every((branch, i) => sameArm(branch, b.arms[i], scope));
    // Distinct placeholders are never equated by their shape or annotation.
    case 'sorry': return a === b && equal(a.type, b.type, scope);
    default: return a === b;
  }
}

// Syntactic equality up to renaming of bound variables, without reduction.
/** @param {Term} a @param {Term} b @param {ReadonlyMap<Var, Var>} [renaming] */
export function alphaEqual(a, b, renaming) {
  /** @type {Scope} */
  let scope;
  if (renaming) for (const [left, right] of renaming) scope = { left, right, parent: scope };
  return equal(a, b, scope);
}
