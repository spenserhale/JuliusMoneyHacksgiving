# Julius face rig

Vendored from the shared workspace's `branding/julius-svg-rig/`. Keep these runtime files together so a standalone checkout can build without the parent workspace.

- `julius-face.js`: custom element, animation and reduced-motion handling.
- `rig-core.js`: expression geometry and interpolation.
- `traced-base.js`: generated vector contours from the approved logo.
- `julius-face.css`: external shadow stylesheet for the site's strict `style-src 'self'` policy.
- `julius-face.d.ts`: browser-facing types for TypeScript callers.

The hero and chat start skeptical with idle blinks. The hero then plays the `data-cues` on each of its lines. Chat switches to thinking on a valid native form submission, then the server-rendered response starts skeptical again. Each homepage clip has an idling face played by its own `data-cues`, written beside the clip in `clips.ts` and timed to what is on screen. Together they use all seven expressions. The last cue is the face the clip rests on. Only the fourth clip turns pleased. `brand/julius-pleased.svg` is the shared rig's static pleased state, used as that clip's fallback without JavaScript.

The existing image is light-DOM fallback if the module cannot load; the custom element's shadow tree replaces its rendering when ready. Layout space is reserved before either loads. No separate image-swap loader is needed.

The rig is bundled into `landing.js`, and the app at `/web` serves these files as they are; only `face.css` is copied as a separate stylesheet. After refreshing from the shared rig, keep the stylesheet attribute and declaration compatible, rebuild the public demo, run the tests, and check real browser submissions under the unchanged CSP.
