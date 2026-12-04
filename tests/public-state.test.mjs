import test from "node:test";
import assert from "node:assert/strict";
import { toPublicState } from "../supabase/functions/studio-sync/public-state.mjs";

test("public projection strips arbitrary/private persisted fields", () => {
  const result = toPublicState({
    owner_email: "private@example.com",
    room_key_ciphertext: "secret",
    apiToken: "never-return",
    currentScene: "s1",
    scenes: [{ id: "s1", name: "Cena", privateNotes: "hidden", defaultLayers: [{ id: "default-text", type: "text", sceneId: "s1", text: "Padrão", secret: "nested-hidden" }] }],
    layers: [{ id: "l1", type: "text", sceneId: "s1", text: "Olá", secret: "hidden" }],
    settings: { chatUrl: "https://private.example/chat", privateKey: "hidden", stinger: { type: "wipe" } },
    deck: ["s1"]
  });
  assert.equal("owner_email" in result, false);
  assert.equal("room_key_ciphertext" in result, false);
  assert.equal("apiToken" in result, false);
  assert.equal("privateNotes" in result.scenes[0], false);
  assert.equal(result.scenes[0].defaultLayers[0].text, "Padrão");
  assert.equal("secret" in result.scenes[0].defaultLayers[0], false);
  assert.equal("secret" in result.layers[0], false);
  assert.deepEqual(result.settings.stinger, {
    type: "wipe", duration: 4200, entryMs: 850, holdMs: 2500, exitMs: 850,
    cut: 50, volume: 0.7, imageUrl: "", audioUrl: ""
  });
  assert.deepEqual(Object.keys(result.settings).sort(), ["countdown", "stinger"]);
  assert.equal("chatUrl" in result.settings, false);
  assert.equal("privateKey" in result.settings, false);
});

test("public projection rejects unsafe URLs and invalid layer references", () => {
  const result = toPublicState({
    scenes: [{ id: "s1" }],
    layers: [
      { id: "bad", type: "image", sceneId: "s1", src: "javascript:alert(1)" },
      { id: "good", type: "image", sceneId: "s1", src: "https://cdn.example/image.png" },
      { id: "orphan", type: "text", sceneId: "missing", text: "x" }
    ],
    cameraUrl: "http://insecure.example/camera",
    settings: { stinger: { imageUrl: "javascript:alert(1)", audioUrl: "https://cdn.example/audio.mp3" } }
  });
  assert.deepEqual(result.layers.map((layer) => layer.id), ["good"]);
  assert.equal(result.cameraUrl, "");
  assert.equal(result.settings.stinger.imageUrl, "");
  assert.equal(result.settings.stinger.audioUrl, "https://cdn.example/audio.mp3");
});

test("public projection bounds collections and preserves supported countdown data", () => {
  const scenes = Array.from({ length: 30 }, (_, i) => ({ id: "s" + i }));
  const result = toPublicState({
    scenes,
    deck: scenes.map((scene) => scene.id),
    layers: [
      { id: "timer", type: "countdown", sceneId: "s0", timerStatus: "paused", remainingSeconds: 90 },
      { id: "camera", type: "camera", sceneId: "s0", cameraDeviceId: "camera-device-1", cameraStreamId: "camera-main" }
    ]
  });
  assert.equal(result.scenes.length, 20);
  assert.equal(result.deck.length, 20);
  assert.equal(result.layers[0].timerStatus, "paused");
  assert.equal(result.layers[0].remainingSeconds, 90);
  assert.equal(result.layers[1].cameraDeviceId, "camera-device-1");
  assert.equal(result.layers[1].cameraStreamId, "camera-main");
  assert.equal(result.layers[1].cameraStreamId, "camera-main");
});


test("public projection preserves intentionally empty scene defaults", () => {
  const result = toPublicState({ scenes: [{ id: "s1", defaultLayers: [] }], layers: [] });
  assert.deepEqual(result.scenes[0].defaultLayers, []);
});
