# Hot Word

https://peterkuo.github.io/hot-word/

Zero-setup pass-the-phone party bomb game for iPhone, iPad, Android phones and tablets, and desktop browsers. Pick a prompt category, tap **Start bomb**, call out an answer aloud, and tap the giant **Pass bomb** button to hand the phone to the next player. A random hidden fuse ticks down with an accelerating Web Audio heartbeat and pulsing radial glow—no remaining seconds are ever shown. Whoever holds the phone when it blows spins the penalty wheel!

## Features

- **Instant 1-second setup**: Choose from 5 pools (**All Mixed**, **Everyday**, **Food & Night Market**, **Work & Life**, **Pop & Geek**) and 3 hidden fuse paces (**Fast** 10–22s, **Normal** 18–45s, **Slow** 30–60s).
- **Hidden accelerating heartbeat**: Web Audio synthesizes a low-end *lub-dub* pulse that speeds up non-linearly with subtle tempo jitter so players cannot count beats to predict the explosion. Audio starts only after your first tap, with zero silent keep-alive audio and a quick mute toggle.
- **120 curated bilingual prompts**: 30 prompts per category in natural Traditional Chinese (`zh-TW`) and English (`en`), drawn via a no-repeat shuffle bag that avoids immediate repeats on reshuffle.
- **Custom prompts (local only)**: Open **?** to paste custom prompts (one per line), mix them into the deck or play custom-only. Everything stays on your device.
- **Explosion summary, penalty wheel & instant rematch**: Full-screen shake, boom sound, revealed actual fuse time, pass count, interactive 10-segment penalty wheel, one-tap shareable battle report, and a 360ms post-boom tap guard before a seamless next round.

## Page views

On the official site, [GoatCounter](https://www.goatcounter.com/help/privacy) counts online page visits under the fixed path `/hot-word/`. The request uses a fixed title and a random cache buster. It excludes URL parameters, fragments, custom prompts, and gameplay actions. Local previews, offline launches, and downloaded files skip counting.

## Updates and offline use

Browser tabs check for a new release each time you open or reload the page. An installed app keeps a separate copy; use **? → Check for updates and install** inside the installed app to upgrade it. Active or paused rounds prevent automatic reloads. Both modes work offline using their last complete cached copy.

To keep a fixed copy, press **Ctrl+S** / **⌘S** or use **? → Download offline HTML**. The saved HTML file never updates itself even when online.

- **iPhone / iPad**: Open in Safari, tap **Share** → **Add to Home Screen** → **Add**.
- **Android**: Open in Chrome, tap **⋮** → **Install** or **Add to Home screen**.

## Languages and privacy

The interface shell, help dialog, install instructions, and version history include all 18 languages (falling back to English when the primary browser language is unsupported). Prompt decks and penalties natively support Traditional Chinese (`zh-TW`) and English (`en`).

All preferences and custom prompts are stored only in `localStorage` on your device with zero uploads, zero external CDNs, and zero accounts.

## Limitations

- On iPhone/iPad, turn off the hardware silent switch to hear the synthesized heartbeat.
- Locking the screen or switching apps automatically pauses an active round to prevent unseen explosions.
- Vibration feedback depends on browser/device support (`navigator.vibrate`, unavailable in iOS Safari).

## Development

Requires Node.js 22.15+ (or 24+) and Git. Run from the project root:

```sh
node tools/icons.mjs
node tools/prepare-preview.mjs
node --test tools/verify.mjs
node tools/preview.mjs
```

## Author and license

I write under the pen name TaiOne, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Handoff](docs/HANDOFF.md) · [Rights](docs/RIGHTS.md)
