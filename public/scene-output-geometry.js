;(function (root, make) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = make(require("./scene-transform-controller"));
  } else {
    root.BobLostSceneOutput = make(root.BobLostSceneTransform);
  }
})(globalThis, (transform) => {
  "use strict";

  /** Existing untouched images deliberately overscan; v2 items are literal. */
  function geometry(layer) {
    const t = transform.read(layer);
    const edited = ["rotation", "crop", "scaleX", "scaleY", "opacity", "fit", "keepAspectRatio"]
      .some(key => Object.prototype.hasOwnProperty.call(layer, key));
    const legacyFullFrame = !edited && layer.type === "image" &&
      t.width >= 95 && t.height >= 95 && Math.abs(t.x - 50) <= 2 && Math.abs(t.y - 50) <= 2;
    return {
      ...t,
      x: legacyFullFrame ? 50 : t.x,
      y: legacyFullFrame ? 50 : t.y,
      width: legacyFullFrame ? Math.max(100, t.width) : t.width,
      height: legacyFullFrame ? Math.max(100, t.height) : t.height,
      opacity: typeof layer.opacity === "number" && Number.isFinite(layer.opacity) ? Math.max(0, Math.min(1, layer.opacity)) : 1,
      legacyFullFrame,
      edited,
    };
  }

  function applyFrame(frame, layer, position) {
    const t = geometry(layer);
    const crop = Object.values(t.crop).some(Boolean)
      ? "inset(" + ["top", "right", "bottom", "left"].map(side => (t.crop[side] * 100) + "%").join(" ") + ")"
      : "none";
    Object.assign(frame.style, {
      position: "absolute",
      left: t.x + "%",
      top: t.y + "%",
      width: t.width + "%",
      height: t.height + "%",
      backgroundColor: "transparent",
      overflow: "hidden",
      isolation: "isolate",
      transformOrigin: "center",
      transform: "translate(-50%,-50%) rotate(" + t.rotation + "deg) scale(" + t.scaleX + "," + t.scaleY + ")",
      clipPath: crop,
      opacity: String(t.opacity),
      zIndex: String(position + 1),
    });
    return t;
  }

  function applyMediaFit(media, layer, t = geometry(layer)) {
    if (layer.type !== "image" && layer.type !== "camera") return;
    media.style.objectFit = ["contain", "cover", "fill"].includes(layer.fit)
      ? layer.fit
      : t.legacyFullFrame ? "fill" : layer.type === "camera" ? "cover" : "contain";
    media.style.transform = layer.type === "camera" && layer.mirror ? "scaleX(-1)" : "";
  }

  /** APKs through 1.0.13 consume only the native camera's centered rectangle. */
  function compatibleNativeFacecamPlacement(layer) {
    if (!layer) return null;
    const t = geometry(layer);
    return {x:t.x, y:t.y, width:Math.max(5,Math.min(100,t.width*t.scaleX)), height:Math.max(5,Math.min(100,t.height*t.scaleY))};
  }

  /**
   * Actual Android MediaProjection input geometry: percent of the output canvas.
   * Old scenes have no screen layer; their existing fullscreen behavior remains.
   * Only a native encoder consumes this metadata. No browser capture is started.
   */
  function nativeScreenPlacement(layers, sceneId) {
    const layer=(Array.isArray(layers)?layers:[]).find(l=>l.type==="screen"&&String(l.sceneId)===String(sceneId));
    if(!layer)return {x:50,y:50,width:100,height:100,visible:true};
    const t=geometry(layer);
    return {x:t.x,y:t.y,width:t.width*t.scaleX,height:t.height*t.scaleY,visible:true};
  }
  return Object.freeze({ geometry, applyFrame, applyMediaFit, compatibleNativeFacecamPlacement, nativeScreenPlacement });
});
