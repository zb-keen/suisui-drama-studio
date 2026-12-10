# 🎬 Suisui Drama Studio

An all-in-one AI short-drama studio: novel/idea → script rewrite → character/scene/prop extraction → reference images → storyboard breakdown → image/video generation → voice-over → FFmpeg final cut.

Built on top of an open-source AI drama tool (see [NOTICE.md](NOTICE.md)), extended with four production layers — **asset locking, a series bible, a voice system, and QC + batch orchestration** — and standardized on Alibaba Cloud Bailian models (one API key for text / image / video / voice).

## Highlights

- **Full pipeline, resumable**: every stage persists state; recovery resumes instead of regenerating.
- **Asset locking**: versioned assets with per-shot pins, so re-generating an image never pollutes locked shots.
- **Series bible**: world/characters/timeline/style/narrative settings + foreshadowing ledger + per-episode summaries, injected into generation and written back after each episode.
- **Voice system**: per-character locked voices, per-line TTS audio assets, sentence-aligned subtitles.
- **QC & batch orchestration**: preflight gate, storyboard QC states, cross-episode batch queue, cost ledger (successes and failures both booked).
- **Human aesthetic gates**: outline, visual lock, voice lock, first-episode storyboard review, final cut — both drive modes stop for a human decision.
- **Dual drive modes**: headless Agent/CLI driving, or step-by-step human operation in the UI — same pipeline, same state machine, hand-over at any time.

## Model setup (Bailian quick setup)

In Settings → **Bailian Quick Setup**, paste one Bailian API key to write all four presets: Qwen text (DashScope OpenAI-compatible endpoint), Wanx images, Wan 3.0 video, and CosyVoice TTS. OpenAI / Gemini / Anthropic / Volcengine / MiniMax official presets remain available per line.

## Quick start

```bash
cd backend && npm install && npm run dev     # http://localhost:5680
cd frontend && npm install && npm run dev    # http://localhost:3014
```

Architecture and the full feature map live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md).

## License & attribution

Licensed under **CC BY-NC-SA 4.0** (non-commercial use; commercial use requires the upstream author's written permission). See [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE).
