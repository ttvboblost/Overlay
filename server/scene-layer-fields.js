const {packStack}=require("../public/source-video-filters.js");
// The wire contract is mirrored by server/scene-layer-fields.js. Keep both
// execution targets bounded and do not project private/unknown source config.
const numberInRange = (value, min, max) => (
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(value, max))
    : undefined
);

function projectSceneLayerFields(layer, type = layer?.type) {
  if (!layer || !["image", "camera", "iframe", "text", "countdown", "screen"].includes(type)) return {};
  const fields = {};
  const filterFields=(type === "screen" || type === "camera") && Array.isArray(layer.videoFilters) ? {videoFilters:packStack(layer.videoFilters)} : {};
  // The native MediaProjection is always the bottom input. The first release
  // supports its actual rectangular geometry only, not crop/rotation/opacity.
  if (type === "screen") {
    return {
      ...filterFields,
      scaleX: numberInRange(layer.scaleX, .01, 10) ?? 1,
      scaleY: numberInRange(layer.scaleY, .01, 10) ?? 1,
      keepAspectRatio: layer.keepAspectRatio !== false,
    };
  }
  const rotation = numberInRange(layer.rotation, -Infinity, Infinity);
  if (rotation !== undefined) fields.rotation = ((rotation % 360 + 540) % 360) - 180;

  for (const key of ["scaleX", "scaleY"]) {
    const value = numberInRange(layer[key], .01, 10);
    if (value !== undefined) fields[key] = value;
  }
  const opacity = numberInRange(layer.opacity, 0, 1);
  if (opacity !== undefined) fields.opacity = opacity;
  if (typeof layer.keepAspectRatio === "boolean") fields.keepAspectRatio = layer.keepAspectRatio;

  if (layer.crop && typeof layer.crop === "object" && !Array.isArray(layer.crop)) {
    const inset = Object.fromEntries(["top", "right", "bottom", "left"].map(
      (side) => [side, numberInRange(layer.crop[side], 0, .98) ?? 0]
    ));
    // Keep the authored start inset and fit the far edge, matching the editor.
    inset.right = Math.min(inset.right, Math.max(0, .98 - inset.left));
    inset.bottom = Math.min(inset.bottom, Math.max(0, .98 - inset.top));
    fields.crop = inset;
  }

  if (["image", "iframe", "camera"].includes(type) && ["contain", "cover", "fill"].includes(layer.fit)) fields.fit = layer.fit;
  if (type === "iframe") {
    for (const key of ["viewportWidth", "viewportHeight"]) {
      const value = numberInRange(layer[key], 64, 4096);
      if (value !== undefined) fields[key] = Math.round(value);
    }
  }
  if (type === "camera" && ["user", "environment"].includes(layer.facingMode)) fields.facingMode = layer.facingMode;

  return {...fields,...filterFields};
}

module.exports = { projectSceneLayerFields };
