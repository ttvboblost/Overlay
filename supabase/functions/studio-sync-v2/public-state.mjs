import { projectSceneLayerFields } from "../_shared/scene-layer-fields.mjs";
import { projectGlobalCamera } from "./global-camera.mjs";

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};

const httpsUrl = (value, max = 2048) => {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? value.slice(0, max) : "";
  } catch {
    return "";
  }
};

const layerSource = (value, type) => {
  if (type === "text" || type === "camera" || type === "countdown" || type === "screen") return "";
  if (typeof value !== "string" || value.length > 700000) return "";
  if (type === "image" && /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) return value;
  return httpsUrl(value, 700000);
};

/**
 * Projects persisted Studio data into the deliberately public OBS/Streamlabs
 * output shape. Never spread persisted objects: unknown/private fields must
 * not cross this boundary.
 */
const projectLayer = (layer, index, sceneIds) => {
  const type = ["image", "iframe", "text", "camera", "countdown", "screen"].includes(layer?.type) ? layer.type : "image";
  const sceneId = String(layer?.sceneId || "");
  if (!sceneIds.has(sceneId)) return null;
  const src = layerSource(layer?.src, type);
  const text = typeof layer?.text === "string" ? layer.text.slice(0, 500) : "";
  if (!["text", "camera", "countdown", "screen"].includes(type) && !src) return null;
  if (type === "text" && !text.trim()) return null;
  const durationMinutes = type === "countdown" ? clamp(layer?.durationMinutes, 1, 1440, 5) : undefined;
  const timerStatus = type === "countdown" && ["idle", "running", "paused", "finished"].includes(layer?.timerStatus) ? layer.timerStatus : "idle";
  const remainingSeconds = type === "countdown" ? clamp(layer?.remainingSeconds, 0, 86400, durationMinutes * 60) : undefined;
  const endsAt = type === "countdown" && timerStatus === "running" ? clamp(layer?.endsAt, 0, Date.now() + 86400000, 0) : null;
  const finishedAt = type === "countdown" && timerStatus === "finished" ? clamp(layer?.finishedAt, 0, Date.now(), 0) : null;
  return {
    id: String(layer?.id || "layer-" + index).slice(0, 50),
    type, sceneId, src, text: type === "screen" ? "" : text,
    name: String(layer?.name || "Camada").slice(0, 100),
    color: /^#[0-9a-f]{6}$/i.test(layer?.color || "") ? layer.color : "#ffffff",
    fontSize: clamp(layer?.fontSize, 8, 240, 56),
    cameraDeviceId: type === "camera" ? String(layer?.cameraDeviceId || "").slice(0, 256) : "",
    cameraStreamId: type === "camera" ? String(layer?.cameraStreamId || "camera").slice(0, 64) : "",
    mirror: type === "camera" && layer?.mirror === true,
    visible: type === "screen" || layer?.visible !== false,
    locked: layer?.locked === true,
    ...projectSceneLayerFields(layer, type),
    x: clamp(layer?.x, 0, 100, 0),
    y: clamp(layer?.y, 0, 100, 0),
    width: clamp(layer?.width, 1, 100, 30),
    height: clamp(layer?.height, 1, 200, 20),
    ...(type === "countdown" ? { durationMinutes, timerStatus, remainingSeconds, endsAt, finishedAt } : {})
  };
};

export function toPublicState(input) {
  const state = input && typeof input === "object" ? input : {};
  const rawScenes = Array.isArray(state.scenes) ? state.scenes.slice(0, 20) : [];
  const seenScenes = new Set();
  let scenes = rawScenes.map((scene, index) => {
    let id = String(scene?.id || "scene-" + index).slice(0, 64);
    if (seenScenes.has(id)) id = (id.slice(0, 54) + "-" + index).slice(0, 64);
    seenScenes.add(id);
    return {
      id,
      name: String(scene?.name || "Cena").trim().slice(0, 40) || "Cena",
      orientation: scene?.orientation === "portrait" ? "portrait" : "landscape"
    };
  });
  const sceneIds = new Set(scenes.map((scene) => scene.id));
  scenes = scenes.map((scene, index) => {
    const hasDefaults = Array.isArray(rawScenes[index]?.defaultLayers);
    const defaults = hasDefaults ? rawScenes[index].defaultLayers.slice(0, 80) : [];
    return { ...scene, ...(hasDefaults ? { defaultLayers: defaults.map((layer, i) => projectLayer(layer, index * 80 + i, sceneIds)).filter(Boolean) } : {}) };
  });
  const requestedScene = String(state.currentScene || "");
  const currentScene = sceneIds.has(requestedScene) ? requestedScene : null;
  const screenScenes = new Set();
  const layers = (Array.isArray(state.layers) ? state.layers.slice(0, 80) : []).map((layer, index) => projectLayer(layer, index, sceneIds)).filter(layer => {
    if (!layer) return false;
    if (layer.type !== "screen") return true;
    if (screenScenes.has(layer.sceneId)) return false;
    screenScenes.add(layer.sceneId);
    return true;
  });
  const deck = [...new Set((Array.isArray(state.deck) ? state.deck : []).map(String).filter((id) => sceneIds.has(id)))].slice(0, 20);
  const rawSettings = state.settings && typeof state.settings === "object" ? state.settings : {};
  const rawStinger = rawSettings.stinger && typeof rawSettings.stinger === "object" ? rawSettings.stinger : {};
  const rawCountdown = rawSettings.countdown && typeof rawSettings.countdown === "object" ? rawSettings.countdown : {};
  const countdownStatus = ["idle", "running", "paused", "finished"].includes(rawCountdown.status) ? rawCountdown.status : "idle";
  const countdown = {
    status: countdownStatus,
    remainingSeconds: clamp(rawCountdown.remainingSeconds, 0, 86400, 300),
    endsAt: countdownStatus === "running" ? clamp(rawCountdown.endsAt, 0, Date.now() + 86400000, 0) : null,
    finishedAt: countdownStatus === "finished" ? clamp(rawCountdown.finishedAt, 0, Date.now(), 0) : null
  };
  const entryMs = clamp(rawStinger.entryMs, 250, 3000, 850);
  const holdMs = clamp(rawStinger.holdMs, 1000, 10000, 2500);
  const exitMs = clamp(rawStinger.exitMs, 250, 3000, 850);
  const stinger = {
    type: ["slide", "wipe", "flash"].includes(rawStinger.type) ? rawStinger.type : "slide",
    duration: entryMs + holdMs + exitMs,
    entryMs, holdMs, exitMs,
    cut: clamp(rawStinger.cut, 10, 90, 50),
    volume: clamp(rawStinger.volume, 0, 1, 0.7),
    imageUrl: httpsUrl(rawStinger.imageUrl),
    audioUrl: httpsUrl(rawStinger.audioUrl)
  };
  return {
    currentScene, scenes, deck,
    cameraUrl: httpsUrl(state.cameraUrl),
    layers: scenes.length ? layers : [],
    settings: { stinger, countdown, ...(projectGlobalCamera(rawSettings.globalCamera) ? {globalCamera:projectGlobalCamera(rawSettings.globalCamera)} : {}) },
    updatedAt: clamp(state.updatedAt, 0, Date.now() + 86400000, Date.now())
  };
}
