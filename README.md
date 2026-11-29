# Proving with Pipes

Visual explorations of proof construction as a factory. Browse the [concept art](concept-art/) for illustrated directions, interactive studies, and rendered wiring diagrams.

Serve the repository root to view the pages:

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/concept-art/>. The rendered studies are static snapshots, not a proof checker.

The logic core lives in [core/](core/), the floor editor in [editor/](editor/), and a teaching campaign in [campaign/](campaign/). Run all tests with `node --test`. Mockups in `concept-art/` are design snapshots and are not kept up to date. The agreed floor rules and the design direction are in [design notes](design-notes.md).

See [LICENSE](LICENSE) for licensing.
