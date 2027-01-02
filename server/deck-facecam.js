"use strict";
const {updateGlobalCamera,updateGlobalCameraFilters}=require("./global-camera");

// The Deck only changes visibility on the camera layer of the current scene.
// Never accept a scene snapshot from a remote Deck, which can be stale.
function updateDeckFacecam(state, command) {
  if(command?.scope==="global-filters")return updateGlobalCameraFilters(state,command.videoFilters);
  if(command?.scope==="global"){
    if(command.nativeCaptureEnabled!==undefined&&typeof command.nativeCaptureEnabled!=="boolean")return null;
    return updateGlobalCamera(state,command.visible,command.nativeCaptureEnabled);
  }
  if (!state || typeof command?.visible !== "boolean" ||
      typeof command.sceneId !== "string" || command.sceneId !== state.currentScene ||
      typeof command.layerId !== "string") return null;
  const index = state.layers.findIndex(layer => layer.sceneId === state.currentScene && layer.type === "camera" && layer.id === command.layerId);
  if (index < 0) return null;
  const layers = state.layers.slice();
  layers[index] = { ...layers[index], visible: command.visible };
  return { ...state, layers, updatedAt: Date.now() };
}

module.exports = { updateDeckFacecam };
