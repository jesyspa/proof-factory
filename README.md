# Proving with Pipes

Serve the repository root with `python3 -m http.server 8000`, then open one of these pages:

- [Lambda Floor Prototype](http://localhost:8000/lambda-floor-prototype/play.html) — playable puzzles and a free editor. Its JavaScript checker covers the workshop's supported fragment; it does not invoke Lean. The [older ten-board editor](lambda-floor-prototype/archive/fixed-floor-6191218.html) is a separate, standalone build.
- [Concept art](http://localhost:8000/concept-art/) — factory illustrations, interactive visual studies, and earlier versions. These are design proposals, not the checked editor.
- [Checked studies](http://localhost:8000/checked-studies/) — Python-checked wiring diagrams, plus [arithmetic circuits](checked-studies/arithmetic.html), a [proof comparison](checked-studies/compare.html), and the original [proof and wiring atlas](checked-studies/proof-atlas/index.html). The Lean snippets are references; see the official [Lean Language Reference](https://lean-lang.org/doc/reference/latest/) and [Theorem Proving in Lean 4](https://lean-lang.org/theorem_proving_in_lean4/).

Run the checks from the repository root:

```sh
node --test lambda-floor-prototype/test_*.js
python3 -B -m unittest discover -s checked-studies
```

The Python renderer and its tests require Graphviz (`dot`). Run `python3 -B checked-studies/draw.py` to regenerate the wiring bench and arithmetic pages; run `python3 -B checked-studies/proof-atlas/draw.py` for the original atlas.

See [snapshot notes](SNAPSHOT.md) for provenance and exclusions. The repository [license](LICENSE) is unchanged.
