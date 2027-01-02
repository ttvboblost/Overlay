# Source-specific video filters (candidate — not released)

## User-facing contract

Camera and screen capture have separate filter lists. A filter can be added from a catalog, individually enabled/disabled, reordered or removed. Presets instantiate editable filters, not a global look. Defaults are neutral and a reset affects only the selected source. Existing overlays, stinger, chat/audio and the other source must be pixel-identical when a source's filters change.

Catalog: color correction (hue, saturation, contrast, brightness, gamma, temperature), sharpness, LUT (.cube), chroma/color key, spatial noise reduction, crop/mask. Presets: Natural, Vibrante, Cinemático, Gaming, and a user-provided YouCut reference (hue/contrast/saturation +30; these are reference UI values, not a verified YouCut color transform).

## Actual rendering boundaries

- `ScreenSource` -> source-only GLSL (including resize/crop in `NativeScreenPlacementFilter`) -> WebView overlay -> local facecam compositing -> encoder. Never place a color correction after the overlay or facecam.
- Native local facecam (`NativeScreenFacecam`) needs its own camera sampling transform *before blending with the existing screen*. RootEncoder's `SurfaceFilterRender` draws the already-composed screen plus an independent surface; a filter mounted after it would be incorrect. A new per-surface shader must preserve SurfaceTexture lifecycle, sprite placement, mirror and alpha.
- Camera-only native stream uses the same camera filter list before any WebView overlay.
- Remote A01 camera pixels are rendered by the output WebView; apply filters to that video's texture only, before compositing the other DOM elements. Maintain camera ownership/permission and avoid a second camera capture.
- Live Stream preview while streaming should continue to use encoder output; Home is status-only; editor preview can render the same filter graph on a provided source only. Do not promise real screen preview in an editor that does not have MediaProjection access.
- Keep per-scene screen list and a separate room-wide camera list, preserving global camera across scene switches. Fields must be sanitized consistently in Render and all relevant Supabase edge projections, preserving empty/reset semantics; a stale controller must not overwrite newly saved camera filters.
- Older clients: neutral values behave exactly as before. Detect native support before enabling non-neutral native filters; do not silently send unfiltered output or require a new APK for neutral existing scenes. No production deployments until native + web + edge compatibility passes.

## Release gates

1. Pixel tests with distinct screen, camera, and overlay patterns: toggle each source independently, verify only intended pixels change. Test identity/no-op, filter reorder, key transparency and crop outside rectangle.
2. Persist/reload and scene switch between separate profiles. Test reconnect, old APK capability rejection, reset, invalid/oversized LUT, unauthorized state and scope.
3. Android emulator recording sample + decoded frames; real G42/A01 performance verification separately. No real public live test or changed production deployment.
4. Actual user UI: editor/filters, preconfigured list, reorder, toggles, reset and visual feedback. No Premium/Stripe changes.
