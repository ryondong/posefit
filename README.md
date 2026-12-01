# PoseFit

PWA that takes a photo (gallery, camera, paste, or an image link) and re-shoots the same
person in a pose picked from the [PoseWear](https://posewear.pages.dev/#depth) catalogues,
using an image-editing model the user supplies.

- Pose data: `data/poses.json` — depth maps and line art, trimmed from the site's own
  `assets/poses.json` and `assets/depths.json` by `tools/build-data.py` (288 poses each, 5 angles each).
  Images stay on the catalogue's host and are fetched through `images.weserv.nl`, which adds the
  CORS headers the host lacks and caps the size sent to the model.
- Model: works with **no key** by default — the request goes to a public Hugging Face Space that takes
  the person photo and the pose reference as two inputs (Gradio queue over SSE, CORS-open, ~20 s,
  no account). Keys are optional: nano-gpt (`nano-banana-2.1`, the build key is baked in), OpenAI,
  Gemini and a custom relay are in Settings. If the free GPU is out of quota or down, the run
  continues on the keyed model and says so.
- The prompt leads with the camera: the chosen angle is spelled out (square-on, 45°, profile,
  above, below), and the guide image — not the phone photo — owns pose, camera and crop. Waist-up
  references stay waist-up instead of growing invented legs.
- Prompt follows the site's own grammar: posture from the sketch, near/far order from the depth map,
  the photo's outfit kept unless told otherwise.

## Layout

    index.html  style.css  app.js  sw.js  manifest.webmanifest
    data/poses.json     pose + depth catalogue (built, do not hand-edit)
    icons/              app icons (scripts in tools/, run by hand)
    tools/build-data.py regenerates the catalogue from posewear.pages.dev

## Local run

    python -m http.server 8899     # http://127.0.0.1:8899/

Service worker caches the shell; bump `SHELL` in `sw.js` and the `?vN` query on `style.css` /
`app.js` in `index.html` (and in `SHELL`'s file list) when shipping shell changes — otherwise phones
keep the cached copy.

## Deploy

Live at <https://posefit.pages.dev> (Cloudflare Pages project `posefit`):

    npx wrangler pages deploy . --project-name posefit


## Credits

Pose and depth images belong to posewear.pages.dev and the galleries it aggregates
(AI Pose Gallery, AI Pose Depth Gallery by ギア / @giaaibusi). Depth data is the site's
unofficial localised mirror; two-person poses sit behind the catalogue's 18+ flag.
