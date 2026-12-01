import { CheckError } from './checker.mjs';
import { arrow, atom, call, equality, inferBinder, isFloorConstant, logicNotation, numeral, shownName } from './notation.mjs';
import { alphaEqual } from './alpha-equal.mjs';
import { anyTerm, app, constant, instantiate, lam, occurs, pi, refinement, spine, substitute, variable } from './terms.mjs';

// The core makes all arguments explicit, including these Lean prelude binders.
// Drop a prefix only on a full application. Some arguments need to be named
// because the remaining arguments don't determine them (e.g. Or.inl's RHS).
export const implicitArguments = new Map([
  ['Eq', { arity: 3, skip: 1 }],
  ['Eq.refl', { arity: 2, skip: 1 }],
  ['congrArg', { arity: 6, skip: 4 }],
  ['And.intro', { arity: 4, skip: 2 }],
  ['And.left', { arity: 3, skip: 2 }],
  ['And.right', { arity: 3, skip: 2 }],
  ['Or.inl', { arity: 3, skip: 2, named: [[1, 'b']], result: 'Or' }],
  ['Or.inr', { arity: 3, skip: 2, named: [[0, 'a']], result: 'Or' }],
  ['Exists', { arity: 2, skip: 1 }],
  ['Exists.intro', { arity: 4, skip: 2, named: [[1, 'p']], result: 'Exists' }],
  ['Exists.elim', { arity: 5, skip: 3 }],
  ['List.nil', { arity: 1, skip: 1 }],
  ['List.cons', { arity: 3, skip: 1 }],
  ['Or.elim', { arity: 6, skip: 3 }],
  ['Iff.intro', { arity: 4, skip: 2 }],
  ['Iff.mp', { arity: 3, skip: 2 }],
  ['Iff.mpr', { arity: 3, skip: 2 }],
  ['Eq.symm', { arity: 4, skip: 3 }],
  ['Eq.trans', { arity: 6, skip: 4 }],
  ['Prod.mk', { arity: 4, skip: 2 }],
  ['Prod.fst', { arity: 3, skip: 2 }],
  ['Prod.snd', { arity: 3, skip: 2 }],
  ['Sum.inl', { arity: 3, skip: 2, named: [[1, 'β']], result: 'Sum' }],
  ['Sum.inr', { arity: 3, skip: 2, named: [[0, 'α']], result: 'Sum' }],
  ['Option.none', { arity: 1, skip: 1 }],
  ['Option.some', { arity: 2, skip: 1 }],
  ['Nat.le.refl', { arity: 1, skip: 1 }],
  ['Nat.le.step', { arity: 3, skip: 2 }],
]);

// The implicit arguments of a prelude constant, or of a constructor of a
// declared inductive: Lean makes its family's parameters implicit, and needs
// a parameter named when no field mentions it (`Tree.leaf (α := Nat)`).
export function implicitInfo(core, name) {
  const known = implicitArguments.get(name);
  if (known) return known;
  let entry;
  try { entry = core.declaration(name); } catch { return undefined; }
  // A projection takes its structure's parameters implicitly.
  if (entry.projection) {
    const { parameters } = entry.projection.family;
    return parameters ? { arity: parameters + 1, skip: parameters } : undefined;
  }
  const { family } = entry;
  if (entry.kind !== 'constructor' || !family.declared || !family.parameters) return undefined;
  if (!entry.implicit) {
    const hints = [];
    for (let t = family.type; hints.length < family.parameters; t = t.body) hints.push(t.v.hint);
    const params = [];
    let t = entry.type;
    for (; params.length < family.parameters; t = t.body) params.push(t.v);
    const domains = [];
    for (; t.tag === 'pi'; t = t.body) domains.push(t.domain);
    const named = params.flatMap((v, i) => domains.some((d) => occurs(v, core.whnf(d))) ? [] : [[i, hints[i]]]);
    entry.implicit = { arity: family.parameters + entry.fields, skip: family.parameters, result: family.name,
      ...(named.length ? { named } : {}) };
  }
  return entry.implicit;
}

// Constants a declared inductive introduces take their arguments as written.
const declaredExplicitly = (entry) => Boolean(entry.declared || entry.family?.declared);

const explicit = new Set(['Nat', 'Nat.zero', 'Nat.succ', 'Nat.le', 'List', 'And', 'Or', 'Iff', 'True', 'True.intro', 'False',
  'Unit', 'Unit.unit', 'Bool', 'Bool.false', 'Bool.true', 'Prod', 'Sum', 'Option', 'Classical.em']);
// Words Lean 4.33's parser (Init only) reads as tokens, so a binder named one
// fails to parse. Collected by trying each token word as a binder name.
const keywords = new Set(('Prop Sort StateRefT Type _ abbrev add_decl_doc assert_not_exists assert_not_imported at attribute ' +
  'axiom bif binder_predicate break builtin_cbv_simproc builtin_cbv_simproc_decl builtin_dsimproc ' +
  'builtin_dsimproc_decl builtin_grind_propagator builtin_initialize builtin_simproc ' +
  'builtin_simproc_decl by by_elab calc catch cbv_eval cbv_simproc cbv_simproc_decl class coinductive ' +
  'coinductive_fixpoint continue dbg_trace declare_bitwise_int_theorems declare_bitwise_uint_theorems ' +
  'declare_int_theorems declare_simp_like_tactic declare_syntax_cat declare_uint_theorems ' +
  'decreasing_by def deprecated_module deprecated_syntax deriving do docs_to_verso dsimproc ' +
  'dsimproc_decl elab elab_rules else end eval_prec eval_prio example exists export extends finally ' +
  'for forall from fun generalizing grind_annotated grind_pattern grind_propagator have haveI hiding ' +
  'idbg if import in include include_str inductive inductive_fixpoint inferInstanceAs infix infixl ' +
  'infixr init_grind_norm init_quot initialize instance leading_parser let letI let_delayed let_expr ' +
  'let_fun let_tmp local logNamedError logNamedErrorAt logNamedWarning logNamedWarningAt macro ' +
  'macro_rules match match_expr matches max_prec meta mod_cast mut mutual namespace nat_lit no_index ' +
  'nofun nomatch noncomputable nonrec norm_cast_add_elim notation omit opaque open partial ' +
  'partial_fixpoint postfix prefix private protected public recommended_spelling ' +
  'register_error_explanation register_sym_dsimp register_sym_simp register_tactic_tag renaming repeat ' +
  'return run_cmd run_elab run_meta scoped seal section set_library_suggestions set_option show ' +
  'show_term show_term_elab simproc simproc_decl sorry structure suffices syntax tactic_alt ' +
  'tactic_extension tactic_name tactic_tag termination_by then theorem throwNamedError ' +
  'throwNamedErrorAt trailing_parser try unif_hint universe unless unlock_limits unsafe unseal until ' +
  'using variable where while with with_weak_namespace without_expected_type').split(' '));
// Lean's identifier letters: ASCII letters, _, and Greek except λ, Π and Σ.
const LETTER = "A-Za-z_\\u0391-\\u039f\\u03a1\\u03a2\\u03a4-\\u03ba\\u03bc-\\u03dd";
const IDENT = new RegExp(`^[${LETTER}][${LETTER}0-9']*$`);
const NON_IDENT = new RegExp(`[^${LETTER}0-9']`, 'g');
const ident = (s) => IDENT.test(s) && !keywords.has(s) ? s : `«${s}»`;
const globalName = (name) => numeral(name) ? name : shownName(name).split('.').map(ident).join('.');

// Expose literal motive binders without unfolding declarations in the output.
function applyMotive(term, args) {
  let i = 0;
  while (term.tag === 'lam' && i < args.length) term = instantiate(term, args[i++]);
  return app(term, ...args.slice(i));
}

export function printDefinition(core, name, options) {
  const d = core.declaration(name);
  if (d.kind !== 'definition') throw new Error(`Not a definition: ${name}`);
  return printChecked(core, d, options);
}

// A declared inductive as a Lean `inductive` command, or a structure as a
// `structure` command. Its parameters keep their names, which named
// arguments (`(α := Nat)`) refer to.
export function printInductive(core, name) {
  const family = core.declaration(name);
  if (!family.declared) throw new Error(`Not a declared inductive: ${name}`);
  const ctors = [...family.constructors.values()];
  const { render, extend, fresh, typeOf } = printer(core, name, [family.type, ...ctors.map((c) => c.type)]);
  let scope = new Map();
  let type = family.type;
  const params = [];
  const vars = [];
  for (let i = 0; i < family.parameters; i++, type = type.body) {
    const v = ident(type.v.hint);
    params.push(` (${v} : ${render(type.domain, scope, 2)})`);
    scope = extend(scope, type.v, v);
    typeOf.set(type.v, type.domain);
    vars.push(type.v);
  }
  const lines = ctors.map(({ name: ctor, type: signature }) => {
    const values = new Map();
    for (const v of vars) {
      values.set(signature.v, v);
      signature = signature.body;
    }
    // Named fields print as binders, as the declaration wrote them.
    signature = substitute(signature, values);
    let inner = scope;
    const fields = [];
    // A structure's fields keep their names, which are its projections'.
    if (family.projections) {
      for (; signature.tag === 'pi'; signature = signature.body) {
        const v = ident(signature.v.hint);
        fields.push(`  ${v} : ${render(signature.domain, inner, 4)}`);
        typeOf.set(signature.v, signature.domain);
        inner = extend(inner, signature.v, v);
      }
      return fields.join('\n');
    }
    for (; signature.tag === 'pi' && signature.v.hint !== 'unused'; signature = signature.body) {
      const v = fresh(signature.v.hint, inner);
      fields.push(` (${v} : ${render(signature.domain, inner, 4)})`);
      typeOf.set(signature.v, signature.domain);
      inner = extend(inner, signature.v, v);
    }
    const short = ctor.slice(name.length + 1);
    return `  | ${ident(short)}${fields.join('')} : ${render(signature, inner, 4)}`;
  });
  const keyword = family.projections ? 'structure' : 'inductive';
  return `${keyword} ${globalName(name)}${params.join('')} : ${render(type, scope, 2)} where\n${lines.map((l) => `${l}\n`).join('')}`;
}

export function printDraft(core, draft, options) {
  return printChecked(core, core.checkDraft(draft), options);
}

// A rejected but complete floor has no checked declaration in the core.
export function printCandidate(core, candidate, options) {
  let theorem = false;
  try { theorem = core.whnf(core.infer(candidate.type)).level === 0; } catch (error) {
    if (!(error instanceof CheckError)) throw error;
  }
  return printChecked(core, { ...candidate, theorem }, options);
}

// `arity`, when given, is how many leading λs print as parameters; the
// rest stay a `fun` and the type keeps its arrows and ∀s as written.
export function printChecked(core, d, { keepParameterNames = false, arity = Infinity, explicitInputs = false } = {}, proof) {
  const { name } = d;
  const state = printer(core, name, [d.type, d.body], explicitInputs);
  const { fresh, extend, typeOf, printed, chain, render } = state;
  const keyword = d.theorem ? 'theorem' : 'def';
  let { body, type } = d;
  let scope = new Map();
  const parameters = [];
  const binders = [];
  while (body.tag === 'lam' && binders.length < arity) {
    type = core.whnf(type);
    const v = fresh(body.v.hint, scope);
    const [binder, hint, outer, domain] = [body.v, body.v.hint, scope, render(type.domain, scope, 2)];
    parameters.push(() => ` (${keepParameterNames || printed.has(binder) ? v : fresh(hint, outer, false)} : ${domain})`);
    if (binders.length === d.decreasing) chain.add(body.v);
    binders.push({ v: body.v, domain: type.domain });
    typeOf.set(body.v, type.domain);
    scope = extend(scope, body.v, v);
    type = instantiate(type, body.v);
    body = body.body;
  }
  // Lean tries structural recursion first, but caps its candidate search at
  // ten per inductive group. Pin the checked argument if that search may be cut off.
  let termination = '';
  if (binders.length > 10 && d.decreasing !== undefined) {
    const { v, domain } = binders[d.decreasing];
    const isNat = core.whnf(domain).name === 'Nat';
    const candidates = binders.filter((binder, i) => (!isNat || core.whnf(binder.domain).name === 'Nat') &&
      anyTerm(body, (t) => t.tag === 'self' && t.args[i] !== binder.v));
    if (candidates.length > 10) termination = `\ntermination_by structural ${render(v, scope)}`;
  }
  const typeText = render(type, scope, 2);
  const tactic = d.theorem && proof ? proof({ core, state, binders, scope, body, type, decreasing: d.decreasing }) : undefined;
  if (tactic && !tactic.recursive) termination = '';
  const bodyText = tactic ? tactic.text : render(body, scope, 2, 0, type);
  return `${keyword} ${globalName(name)}${parameters.map((p) => p()).join('')} : ${typeText} :=${tactic ? ' by\n' : '\n'}  ${bodyText}${termination}\n`;
}

// The rendering state for one declaration: `name` is what Self prints as,
// and `terms` are scanned for names a binder must not shadow.
function printer(core, name, terms, explicitInputs = false) {
  // The export sits in a namespace whose machines may share a bare name with
  // a prelude constant; only the machine is then reachable unqualified.
  const machines = new Set(core.names().filter(isFloorConstant).map(shownName));
  const global = (name) => !isFloorConstant(name) && machines.has(name.split('.')[0]) ? `_root_.${globalName(name)}` : globalName(name);
  const implicit = { get: (n) => implicitInfo(core, n), has: (n) => Boolean(implicitInfo(core, n)) };
  const ownName = shownName(name).split('.').at(-1);
  const reserved = new Set([ownName, 'id']);
  const reserve = (n) => reserved.add(shownName(n).split('.')[0]);
  for (const term of terms) anyTerm(term, (t) => {
    if (t.tag === 'const') {
      reserve(t.name);
      // Lean warns about a local named like a constructor of its type.
      const entry = core.declaration(t.name);
      const family = entry.kind === 'constructor' ? entry.family : entry.kind === 'inductive' ? entry : undefined;
      for (const ctor of family?.constructors.keys() ?? []) reserved.add(ctor.split('.').at(-1));
    }
    if (t.tag === 'match') for (const { ctor } of t.arms) reserve(ctor);
    return false;
  });
  function fresh(hint, scope, used = true) {
    let stem = hint.replace(NON_IDENT, '_');
    if (!stem || stem === '_') stem = 'x';
    if (!used && !stem.startsWith('_')) stem = `_${stem}`;
    const usedNames = new Set(scope.values());
    let candidate = stem;
    for (let i = 1; reserved.has(candidate) || usedNames.has(ident(candidate)); i++) candidate = `${stem}${i}`;
    return ident(candidate);
  }
  const extend = (scope, v, printed) => new Map(scope).set(v, printed);
  // Binder variables are unique objects, so one map holds every binder's type.
  const typeOf = new Map();
  // Variables the output mentions. A binder whose variable the core term uses
  // only where the printer drops it (a motive, an implicit argument) is unused
  // to Lean, so its name gets an underscore after its scope is printed.
  const printed = new Set();
  // The decreasing parameter and the fields that matches on it bind.
  const chain = new Set();

  // Whether Lean, without an expected type, cannot infer a printed term's type:
  // the implicit arguments the printer drops follow from no explicit argument.
  function ambiguous(term) {
    if (term.tag === 'lam') return ambiguous(term.body);
    const [head, args] = spine(term);
    if (head.tag === 'lam') return ambiguous(head.body);
    const info = head.tag === 'const' && head.name !== 'Eq' && implicit.get(head.name);
    return Boolean(info) && args.length >= info.arity && !info.named && args.slice(info.skip).every(ambiguous);
  }

  function application(term, scope, indent, min, expected) {
    const [head, args] = spine(term);
    const show = (t, prec = 0) => render(t, scope, indent, prec);
    const at = (text, prec) => min > prec ? `(${text})` : text;
    const eta = args.length && localEta(head);
    if (eta) return render(app(eta, ...args), scope, indent, min, expected);
    let fn, prefix = [], explicitArgs = args, argTypes = [];
    if (head.tag === 'const') {
      // Preserve gaps and conflicting wired values even in implicit inputs.
      const skipped = implicit.get(head.name)?.skip ?? 0;
      if (skipped && (explicitInputs || args.slice(0, skipped).some((arg) => anyTerm(arg, (t) => t.tag === 'sorry')))) {
        return at([`@${global(head.name)}`, ...args.map((arg) => show(arg, atom))].join(' '), call);
      }
      // `=` takes its type from a side, so one side must determine it.
      if (head.name === 'Eq' && args.length === 3 && ambiguous(args[1]) && ambiguous(args[2])) {
        const [type, left, right] = args;
        return at(`(${show(left)} : ${show(type)}) = ${show(right, equality + 1)}`, equality);
      }
      if (head.name === 'Not' && args.length === 1) {
        const negated = quantifiedNegation(args[0], scope);
        // The quantifier's body can consume a following operator, even
        // under ¬. Group the whole expression in tighter contexts.
        if (negated) return at(`${negated.prefix}${show(negated.quantified)}`, 0);
      }
      const isNat = (type) => type?.tag === 'const' && type.name === 'Nat';
      const natAlias = (type) => type && !isNat(type) && isNat(core.whnf(type));
      if (numeral(head.name) && natAlias(expected)) return `(${head.name} : Nat)`;
      const aliasOperand = ['Nat.add', 'Nat.mul', 'Nat.le', 'Nat.lt'].includes(head.name) && args.some((arg) => {
        try { return natAlias(arg.tag === 'sorry' ? arg.type : core.infer(arg, typeOf)); }
        catch (e) { if (!(e instanceof CheckError)) throw e; return false; }
      });
      const notation = !aliasOperand && logicNotation(head, args, show);
      if (notation) return at(...notation);
      if (head.name === 'Exists' && args.length === 2) {
        const [domain, pred] = args;
        const binder = pred.tag === 'lam' ? pred.v : variable();
        const body = applyMotive(pred, [binder]);
        return at(quantifier('∃', binder, domain, body, scope, indent), 0);
      }
      // A projection prints as dot notation: `p.x`, then any further arguments.
      const { projection } = core.declaration(head.name);
      if (projection && args.length > projection.family.parameters) {
        const [field, value, ...rest] = [projection.family.projections[projection.index],
          ...args.slice(projection.family.parameters)];
        const text = [`${show(value, atom)}.${ident(field.slice(projection.family.name.length + 1))}`,
          ...rest.map((arg) => show(arg, atom))].join(' ');
        return rest.length ? at(text, call) : text;
      }
      fn = global(head.name);
      const info = implicit.get(head.name);
      if (info && args.length >= info.arity) {
        explicitArgs = args.slice(info.skip);
        // These eliminators determine their branch types from the result and
        // the scrutinee, so constructor calls in the branches need no hints.
        if (expected && args.length === info.arity && (head.name === 'Or.elim' || head.name === 'Exists.elim') &&
            core.convertible(args[2], expected)) {
          let type = core.declaration(head.name).type;
          args.forEach((arg, i) => {
            const binder = core.whnf(type);
            if (i > info.skip) argTypes[i - info.skip] = binder.domain;
            type = instantiate(binder, arg);
          });
        }
        if (info.named && !(expected && spine(core.whnf(expected))[0].name === info.result)) {
          prefix = info.named.map(([i, n]) => `(${ident(n)} := ${show(localEta(args[i]) ?? args[i])})`);
        }
        if (head.name === 'List.nil' && !(expected && spine(core.whnf(expected))[0].name === 'List')) {
          prefix = [`(α := ${show(args[0])})`];
        }
      } else if (info || (!explicit.has(head.name) && !declaredExplicitly(core.declaration(head.name)) &&
        core.declaration(head.name).kind !== 'definition' &&
        core.whnf(core.declaration(head.name).type).tag === 'pi')) {
        fn = `@${fn}`;
      }
    } else if (head.tag === 'self') {
      fn = ident(ownName);
      explicitArgs = [...head.args, ...args];
    } else {
      fn = render(head, scope, indent, call);
    }
    const text = [fn, ...prefix, ...explicitArgs.map((arg, i) => render(arg, scope, indent, atom, argTypes[i]))].join(' ');
    return min > call && (prefix.length || explicitArgs.length) ? `(${text})` : text;
  }

  function quantifiedNegation(quantified, scope) {
    let prefix = '¬';
    let [head, args] = spine(quantified);
    while (head.tag === 'const' && head.name === 'Not' && args.length === 1) {
      prefix += '¬';
      quantified = args[0];
      [head, args] = spine(quantified);
    }
    const exists = head.tag === 'const' && head.name === 'Exists' && args.length === 2 &&
      !anyTerm(args[0], (t) => t.tag === 'sorry');
    const forall = quantified.tag === 'pi' && occurs(quantified.v, quantified.body) && proposition(quantified, scope);
    if (exists || forall) return { prefix, quantified };
  }

  function localEta(term) {
    if (term.tag !== 'lam') return;
    const [fn, args] = spine(term.body);
    if (fn.tag === 'var' && fn !== term.v && args.length === 1 && args[0] === term.v) return fn;
  }

  function quantifier(symbol, binder, domain, body, scope, indent) {
    const v = fresh(binder.hint, scope);
    typeOf.set(binder, domain);
    const annotation = inferBinder(binder, body, (x) => scope.has(x)) ? '' : ` : ${render(domain, scope, indent)}`;
    return `${symbol} ${v}${annotation}, ${render(body, extend(scope, binder, v), indent)}`;
  }

  function proposition(term, scope) {
    const locals = new Map([...scope.keys()].filter((v) => typeOf.has(v)).map((v) => [v, typeOf.get(v)]));
    try {
      return core.whnf(core.infer(term, locals)).level === 0;
    } catch (e) {
      if (!(e instanceof CheckError)) throw e;
      return false;
    }
  }

  function motive(term, arity, scope, indent) {
    const binders = [];
    while (arity && term.tag === 'lam') {
      const v = fresh(term.v.hint, scope);
      const [binder, domain] = [term.v, term.domain];
      const [named, plain] = [`(${v} : ${render(domain, scope, indent)})`, render(domain, scope, indent, arrow + 1)];
      binders.push(() => (printed.has(binder) ? named : plain));
      scope = extend(scope, term.v, v);
      term = term.body;
      arity--;
    }
    // A motive supplied as a value must be eta-expanded into match's telescope.
    const extra = [];
    while (arity--) {
      const v = variable('index');
      const name = fresh(v.hint, scope);
      scope = extend(scope, v, name);
      binders.push(() => `(${name} : _)`);
      extra.push(v);
    }
    const result = render(app(term, ...extra), scope, indent, arrow);
    return [...binders.map((b) => b()), result].join(' → ');
  }

  function render(term, scope, indent, min = 0, expected) {
    const at = (text, precedence) => min > precedence ? `(${text})` : text;
    switch (term.tag) {
      case 'sort': return at(['Prop', 'Type', 'Type 1'][term.level], term.level === 2 ? call : atom);
      case 'sorry': return `(sorry : ${render(term.type, scope, indent)})`;
      case 'var':
        if (!scope.has(term)) throw new Error('Cannot print an unbound variable');
        printed.add(term);
        return scope.get(term);
      case 'const': case 'app': case 'self': return application(term, scope, indent, min, expected);
      case 'pi': case 'lam': {
        const v = fresh(term.v.hint, scope);
        const inner = extend(scope, term.v, v);
        typeOf.set(term.v, term.domain);
        if (term.tag === 'pi') {
          if (occurs(term.v, term.body) && proposition(term, scope)) {
            return at(quantifier('∀', term.v, term.domain, term.body, scope, indent), 0);
          }
          const body = render(term.body, inner, indent, arrow);
          const domain = printed.has(term.v) ? `(${v} : ${render(term.domain, scope, indent)})` :
            render(term.domain, scope, indent, arrow + 1);
          return at(`${domain} → ${body}`, arrow);
        }
        const type = expected && core.whnf(expected);
        const bodyType = type?.tag === 'pi' ? instantiate(type, term.v) : undefined;
        const body = render(term.body, inner, indent, 0, bodyType);
        const binder = printed.has(term.v) ? v : '_';
        return at(`fun (${binder} : ${render(term.domain, scope, indent)}) => ${body}`, 0);
      }
      case 'match': {
        const { indices, scrutinee, arms } = term;
        const discriminants = [...indices, scrutinee];
        const type = applyMotive(term.motive, discriminants);
        const ascribe = (text) => `show ${render(type, scope, indent)} from ${text}`;
        if (!arms.length) {
          const text = `nomatch ${render(scrutinee, scope, indent, arrow)}`;
          return at(expected ? text : ascribe(text), 0);
        }
        const locals = () => new Map([...scope.keys()].filter((v) => typeOf.has(v)).map((v) => [v, typeOf.get(v)]));
        let scrutineeType = scrutinee.tag === 'var' && typeOf.get(scrutinee);
        if (!scrutineeType && indices.length) {
          try { scrutineeType = core.infer(scrutinee, locals()); } catch (e) { if (!(e instanceof CheckError)) throw e; }
        }
        const familyArgs = scrutineeType && spine(core.whnf(scrutineeType))[1];
        const familyParams = familyArgs && familyArgs.slice(0, familyArgs.length - indices.length);
        // The expected type gives Lean a motive for a match on distinct local
        // variables only if abstracting them gives the motive the core checked.
        // Lean abstracts an index variable from the scrutinee's parameters too.
        const vs = discriminants.map(() => variable());
        const localMotive = expected && discriminants.every((t) => t.tag === 'var') &&
          new Set(discriminants).size === discriminants.length &&
          (!indices.length || (familyParams && !indices.some((i) => familyParams.some((p) => occurs(i, p))))) &&
          core.convertible(substitute(expected, new Map(discriminants.map((t, i) => [t, vs[i]]))), applyMotive(term.motive, vs));
        // Lean abstracts even an expression discriminant from the goal. Let
        // it infer a constant motive only when there is nothing to abstract.
        const mentionsScrutinee = (type) => type && anyTerm(type, (t) => core.convertible(t, scrutinee));
        const constantMotive = expected && !indices.length && scrutinee.tag !== 'var' &&
          core.convertible(expected, applyMotive(term.motive, vs)) && !mentionsScrutinee(expected) &&
          ![...scope.keys()].some((v) => mentionsScrutinee(typeOf.get(v)));
        // Lean solves the scrutinee's indices against each constructor's, so an
        // index that is not a variable needs no motive where the goal does not
        // depend on the discriminants.
        const solvedMotive = expected && familyArgs && indices.some((i) => i.tag !== 'var') &&
          arms.length === core.declaration(arms[0].ctor).family.constructors.size && core.convertible(expected, applyMotive(term.motive, vs));
        const inferMotive = !explicitInputs && (localMotive || constantMotive || solvedMotive);
        // Lean 4.33 replaces a variable discriminant in an explicit motive too,
        // and its structural recursion then builds an ill-typed term (a kernel
        // error) for a recursive call in the arms. Matching on `id x` stops
        // Lean from replacing x; it would hide x from structural recursion, so
        // only do it off the decreasing argument's chain of matches.
        const onChain = chain.has(scrutinee);
        const opaque = !inferMotive && !onChain && discriminants.some((t) => t.tag === 'var' && occurs(t, term.motive)) &&
          arms.some((a) => anyTerm(a.body, (t) => t.tag === 'self'));
        // Lean's dependent match on equality can infer the variable RHS
        // index from the proof without listing it as another discriminant.
        // A discriminant that only agrees with that index by reduction is
        // written, so that Lean generalizes it too.
        const omitIndex = inferMotive && indices.length === 1 && familyArgs &&
          spine(core.whnf(scrutineeType))[0].name === 'Eq' && alphaEqual(indices[0], familyArgs[familyArgs.length - 1]);
        // Lean leaves a constructor out only if it can tell the indices are
        // wrong for it; it unifies the scrutinee's type, not a discriminant
        // written for the index, so match on the scrutinee alone.
        const left = !inferMotive && scrutineeType && indices.length &&
          arms.length < core.declaration(arms[0].ctor).family.constructors.size;
        const omitted = omitIndex || left;
        const rendered = (omitted ? [scrutinee] : discriminants).map((t) =>
          opaque && t.tag === 'var' ? `_root_.id ${render(t, scope, indent, atom)}` : render(t, scope, indent, arrow));
        // Inside an arm Lean's structural recursion sees a variable discriminant
        // only as the constructor pattern, so print the variables as the arm's
        // constructor term and indices. That keeps the arm well typed if Lean
        // refines the context: it does when it infers the motive, and nothing
        // in the context or the motive depends on the discriminants otherwise.
        const dependsOn = (t) => discriminants.some((d) => occurs(d, t));
        const refine = familyArgs && discriminants.every((t) => t.tag === 'var') &&
          new Set(discriminants).size === discriminants.length && (inferMotive ||
            (!dependsOn(term.motive) && ![...scope.keys()].some((v) => typeOf.has(v) && dependsOn(typeOf.get(v)))));
        // Each arm sees the index variables replaced (terms.mjs::refinement).
        // Lean generalizes the hypotheses that depend on them only when it
        // infers the motive; otherwise generalize those the arms use by hand:
        // the motive takes them, each arm binds them, and the match gets them.
        const refined = familyParams ? [...refinement(indices, familyParams, indices).keys()] : [];
        let general = [];
        if (refined.length && !inferMotive) {
          const vars = [...scope.keys()].filter((v) => typeOf.has(v));
          const dependent = [];
          for (const v of vars) {
            if ([...refined, ...dependent].some((d) => occurs(d, typeOf.get(v)))) dependent.push(v);
          }
          const needed = new Set(dependent.filter((v) => arms.some((a) => occurs(v, a.body))));
          for (const v of [...dependent].reverse()) {
            if ([...needed].some((u) => occurs(v, typeOf.get(u)))) needed.add(v);
          }
          general = dependent.filter((v) => needed.has(v));
        }
        let motiveTerm = term.motive;
        if (general.length) {
          const peeled = [];
          let body = term.motive;
          while (peeled.length < discriminants.length && body.tag === 'lam') {
            peeled.push(body);
            body = body.body;
          }
          if (peeled.length < discriminants.length) general = [];
          else {
            const rename = new Map(indices.map((t, j) => [t, peeled[j].v]).filter(([t]) => refined.includes(t)));
            const fresh = general.map((g) => variable(g.hint));
            body = general.reduceRight((acc, g, i) => pi(fresh[i], substitute(typeOf.get(g),
              new Map([...rename, ...general.slice(0, i).map((u, k) => [u, fresh[k]])])), acc), body);
            motiveTerm = peeled.reduceRight((acc, l) => lam(l.v, l.domain, acc), body);
          }
        }
        if (left) {
          const x = variable('x');
          motiveTerm = lam(x, scrutineeType, applyMotive(term.motive, [...indices, x]));
        }
        const annotation = inferMotive ? '' : `(motive := ${motive(motiveTerm, left ? 1 : discriminants.length, scope, indent)}) `;
        const pad = ' '.repeat(indent);
        const lines = arms.map(({ ctor, fields, body }) => {
          const entry = core.declaration(ctor);
          const params = entry.family.parameters;
          let armType = constantMotive ? expected : undefined, values;
          if (familyArgs) {
            const paramArgs = familyArgs.slice(0, params);
            let t = paramArgs.reduce((type, p) => instantiate(core.whnf(type), p), entry.type);
            for (const field of fields) {
              const binder = core.whnf(t);
              typeOf.set(field, binder.domain);
              t = instantiate(binder, field);
            }
            const ctorTerm = app(constant(ctor), ...paramArgs, ...fields);
            values = [...spine(core.whnf(t))[1].slice(params), ctorTerm];
            armType = applyMotive(term.motive, values);
            if (refine) body = substitute(body, new Map(discriminants.map((d, i) => [d, values[i]])));
            const sigma = new Map(refined.map((d) => [d, values[indices.indexOf(d)]]));
            if (sigma.size) body = substitute(body, sigma);
            if (general.length) {
              const fresh = general.map((g) => variable(g.hint));
              const types = general.map((g, i) => substitute(typeOf.get(g),
                new Map([...sigma, ...general.slice(0, i).map((u, k) => [u, fresh[k]])])));
              const inner = substitute(body, new Map(general.map((g, i) => [g, fresh[i]])));
              body = general.reduceRight((acc, g, i) => lam(fresh[i], types[i], acc), inner);
              armType = general.reduceRight((acc, g, i) => pi(fresh[i], types[i], acc), armType);
            }
          }
          // Lean refines the hypotheses too; later matches must see their refined types.
          const outerTypes = [];
          if (refine) for (const v of scope.keys()) {
            const t = typeOf.get(v);
            if (!t || !dependsOn(t)) continue;
            outerTypes.push([v, t]);
            typeOf.set(v, substitute(t, new Map(discriminants.map((d, i) => [d, values[i]]))));
          }
          const info = implicit.get(ctor);
          const pattern = info && info.skip <= params ? [global(ctor), ...(ctor === 'Eq.refl' ? ['_'] : [])] :
            [params ? `@${global(ctor)}` : global(ctor), ...Array(params).fill('_')];
          if (onChain) for (const field of fields) chain.add(field);
          let branch = scope;
          for (const field of fields) branch = extend(branch, field, fresh(field.hint, branch));
          const text = render(body, branch, indent + 2, 0, armType);
          for (const [v, t] of outerTypes) typeOf.set(v, t);
          pattern.push(...fields.map((field) => (printed.has(field) ? branch.get(field) : '_')));
          return `${pad}| ${[...(omitted ? [] : indices.map(() => '_')), pattern.join(' ')].join(', ')} => ${text}`;
        });
        const text = `match ${annotation}${rendered.join(', ')} with\n${lines.join('\n')}`;
        if (general.length) return at(`(${text}) ${general.map((g) => render(g, scope, indent, atom)).join(' ')}`, call);
        return at(text, 0);
      }
      default: throw new Error(`Cannot print ${term.tag}`);
    }
  }

  return { fresh, extend, typeOf, printed, chain, render, ident };
}
