<p align="center"><img src="media/readme-hero.jpg" alt="CHIRAL public demo: a spatial ASL science classroom" width="100%"></p>

<p align="center"><strong>A Deaf teacher signs the lesson, and the science, the signing and the captions stay in the same field of view.</strong></p>

<p align="center">
  <a href="https://silizabusiness.github.io/chiral/"><img src="https://img.shields.io/badge/Live_demo-0ea5e9?style=for-the-badge" alt="Live demo"></a>
  <a href="https://youtu.be/k2-7otoPzDo"><img src="https://img.shields.io/badge/Video-e11d48?style=for-the-badge&logo=youtube&logoColor=white" alt="Demo video on YouTube"></a>
  <a href="https://silizabusiness.github.io/chiral/demo/benchmark.json"><img src="https://img.shields.io/badge/IRIS_5_benchmark-f5b942?style=for-the-badge" alt="IRIS 5 benchmark"></a>
</p>

**Demo video (YouTube):** https://youtu.be/k2-7otoPzDo

### Verify in 30 seconds

| # | Check | Open | What you should see |
|---|---|---|---|
| 1 | Live demo (no login, no camera) | [silizabusiness.github.io/chiral](https://silizabusiness.github.io/chiral/) | The recorded classroom: three 3D science lessons driven by signed commands, with captions beside the object being discussed |
| 2 | Demo video | [youtu.be/k2-7otoPzDo](https://youtu.be/k2-7otoPzDo) | The narrated walkthrough on the Pau Pérez YouTube channel |
| 3 | Sign-Speak IRIS 5 benchmark | [demo/benchmark.json](https://silizabusiness.github.io/chiral/demo/benchmark.json) | Recorded live measurements: the adaptive glimpse, glance and gaze cascade maps 15/15 clips at an estimated $0.172, versus 14/15 at $0.353 for always-gaze |
| 4 | Benchmark source in the repo | [public/demo/benchmark.json](https://github.com/silizabusiness/chiral/blob/main/public/demo/benchmark.json) | The same recorded measurements, committed with the code |
| 5 | License | [LICENSE](https://github.com/silizabusiness/chiral/blob/main/LICENSE) | MIT |

---

<p align="center"><img src="public/chiral-logo.png" alt="CHIRAL logo" width="180"></p>

<h1 align="center">CHIRAL</h1>
<p align="center"><strong>A spatial ASL classroom. Science, signing and captions in the same field of view.</strong></p>

CHIRAL is a Deaf-first science classroom for the Sign-Speak IRIS 5 Hackathon. A Deaf teacher signs a lesson, IRIS 5 recognizes it, and a deterministic action graph controls an interactive Three.js scene. Captions appear next to the object being discussed. Students ask questions and answer assessments in ASL, and teachers reply with Sign-Speak signing avatars.

**[Open the public recorded demo](https://silizabusiness.github.io/chiral/)**

The logo is a mirrored C formed by two brushed-titanium forms, with an amber seam between them: chirality, the relationship between left and right hands.

## Lessons

| Lesson | What learners explore |
|---|---|
| Electric Circuit Lab | Battery, knife switch, resistor, ammeter, lamp, electron flow and a simulated fuse |
| Solar System Orrery | Sun, six planets, Earth's Moon, Saturn's rings, axial tilt, orbital speed and gravity |
| Water Cycle Basin | Evaporation, condensation, rainfall, river runoff and freezing |

## Run locally

Requires Node.js 22 or later.

```bash
npm install
cp -n .env.example .env.local
# Add your Sign-Speak secret key to .env.local (optional for replay mode)
npm run build
npm start
```

Open http://127.0.0.1:8787. Set `PORT` to use another port. For development, run `npm run dev` and open http://127.0.0.1:5173.

```bash
npm test
npm run build
```

The browser check scripts in `scripts/` use a local Chrome installation and expect the server on the port specified in each script.

## Sign-Speak integration

- `POST /v1/files`: uploads consented video, with `purpose=input` before the file.
- `POST /v1/sign/translations`: starts with `iris.5.glimpse` and accepts a direct lesson intent scoring at least 0.90. Otherwise it calls `iris.5.glance`, and calls `iris.5.gaze` if the result is still uncertain, indirect or disputed. The user threshold always remains a minimum.
- `POST /v1/sign/generations`: generates the teacher's ASL avatar reply using `slg.3.md`.
- `POST /v1/realtime/client_secrets` and WebRTC calls: optional live provisional captions from the camera.
- `POST /v1/feedback`: optional teacher correction sent to Sign-Speak.
- `DELETE /v1/files/{id}`: removes uploaded files after recognition and deletes session media when the user deletes their data.
- Signed webhooks: Standard Webhooks verification with timestamp and duplicate checks.

The secret key stays on the server. The proxy enforces session isolation, consent, rate limits, idempotency and a process-wide credit budget.

## Demo and privacy modes

- **REPLAY / OFFLINE FALLBACK** works without login or a camera. It replays recognition results actually recorded from Sign-Speak on synthetic ASL avatar videos.
- **LIVE IRIS 5 API** sends the selected prepared clip, webcam recording or uploaded video to the live API after explicit consent.
- All 19 bundled clips in `public/demo/` were generated by Sign-Speak's avatar. No human signing footage is included.
- Sign-Speak Commercial Terms section 3.4 requires written approval before a public interface uses the service. Public live processing is therefore disabled by default. Obtain approval before setting `CHIRAL_PUBLIC_LIVE_APPROVED=true`; public camera capture additionally requires `CHIRAL_PUBLIC_CAPTURE_APPROVED=true`.

## Public static demo

The same production build works on GitHub Pages. If no Node backend is available, the browser runs the classroom entirely in recorded replay mode. All three 3D lessons, 19 avatar videos, Q&A, quizzes, caption exports, snapshots and privacy controls remain available. Static hosting never sends live requests to Sign-Speak and never opens the camera.

Run `npm run build` and deploy the contents of `dist/` to the repository's `gh-pages` branch.

## Recorded benchmark

`public/demo/benchmark.json` records live measurements for 15 lesson clips, each processed by all three IRIS 5 models. Three clips (double voltage, short circuit and solar reset) were regenerated with simpler phrasing before this comparison.

| Strategy | API calls | Average latency | Estimated total cost | Transcript mapped to expected command |
|---|---:|---:|---:|---:|
| Adaptive cascade | 24 | 26.37 s | $0.172 | 15 / 15 |
| Always Gaze | 15 | 19.26 s | $0.353 | 14 / 15 |

The adaptive cascade reduced estimated cost by 51% and used the first Glimpse result for 7 of 15 clips. Because its calls are sequential, its average latency was still higher than Always-Gaze.

These measurements use synthetic avatar clips and do not establish accuracy for human signers. IRIS 5 confidence values are relative scores, not calibrated probabilities. The contextual parser was developed using these same recorded clips, so the result is not an independent accuracy evaluation. Indirect interpretations, model disagreements and low-confidence results require confirmation before acting.

Costs are estimates derived from the account's usage report, using $0.25 per credit.

## Limitations

- Session data is held in server memory and is lost when the server restarts.
- Deleting data removes CHIRAL's copies and requests deletion of tracked Sign-Speak files. Sign-Speak states that deleted file bytes may remain for up to 14 days.
- Solar system distances and sizes are schematic, not to scale.
- The public deployment must serve both the frontend and the Node backend.

## License

Third-party dependencies are used under their respective licenses. Generated avatar videos remain subject to Sign-Speak's terms.

<p align="center"><img src="public/chiral-logo.png" alt="" width="72"><br>CHIRAL — every sign, a new understanding.</p>
