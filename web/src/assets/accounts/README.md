# Account icons

`claude-logo.svg` and `chatgpt-logo.svg` are single-color provider marks from
[LobeHub Icons](https://github.com/lobehub/lobe-icons),
`@lobehub/icons-static-svg` 1.106.0, MIT. Their upstream filenames are
`claude.svg` and `openai.svg`. The marks are trademarks of their respective
owners. The original Claude Code and Codex marks stay in `../providers/`.

Orbit, Leaf, Bolt, and Summit are original 24 × 24 vectors created for Cription
Router. All assets use `currentColor`, work offline, and are bundled with the UI.

Available presets and provider restrictions live in
`internal/accountappearance/presets.json`, shared by the Go validator and UI.
Add the SVG to `appearance.ts` and its preset to that catalog to offer another
icon. Provider marks belong in the provider section; generic icons use `shared`.
