(() => {
  "use strict";
  const MAX_BYTES = 50 * 1024 * 1024;
  const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  const RECOMMENDATION = "Em celulares mais fracos, prefira GIFs de até 5 MiB, 720p e 15–20 FPS; muitos GIFs ou quadros grandes podem causar travamentos. Teste a prévia antes da live. O limite é 50 MiB por arquivo.";
  async function validate(file) {
    if (!file || !TYPES.includes(file.type)) throw Error("Use PNG, JPG, WEBP ou GIF.");
    if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_BYTES) throw Error("O arquivo deve ter entre 1 byte e 50 MiB.");
    if (file.type !== "image/gif") return {};
    const header = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    const signature = String.fromCharCode(...header.slice(0, 6));
    if (header.length !== 10 || !["GIF87a", "GIF89a"].includes(signature)) throw Error("Arquivo GIF inválido.");
    const width = header[6] | header[7] << 8, height = header[8] | header[9] << 8;
    if (!width || !height) throw Error("Dimensões do GIF inválidas.");
    return {ratio:width/height};
  }
  function recommend(files) {
    const gifs = Array.from(files || []).filter(file => file?.type === "image/gif");
    return gifs.length ? RECOMMENDATION : "";
  }
  async function upload(file, roomKey, onStatus = () => {}, signal) {
    const info = await validate(file);
    const aborted = () => { if (signal?.aborted) throw Error("Envio cancelado."); };
    aborted();
    onStatus("Preparando " + file.name + "…");
    const response = await fetch("/api/studio-sync", {method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action:"create-upload",roomKey,name:file.name,mime:file.type,size:file.size}),signal});
    const signed = await response.json().catch(() => ({}));
    if (!response.ok) {
      const messages = {asset_limit_reached:"Você atingiu o limite de 100 arquivos nesta sala.",invalid_file:"Formato ou tamanho inválido. Use arquivos de até 50 MiB.",room_not_found:"A sala ainda não foi inicializada.",room_access_denied:"Você não tem acesso a esta sala."};
      throw Error(messages[signed.error] || "Falha ao preparar envio (HTTP " + response.status + ").");
    }
    const project = new URL(signed.projectUrl);
    if (project.protocol !== "https:" || project.username || project.password || project.pathname !== "/" || project.search || project.hash || signed.bucket !== "studio-assets" || typeof signed.path !== "string" || typeof signed.token !== "string") throw Error("Endereço de armazenamento inválido.");
    const components = signed.path.split("/");
    if (components.length !== 2 || components.some(part => !/^[a-zA-Z0-9._-]+$/.test(part) || part === "." || part === "..")) throw Error("Caminho de armazenamento inválido.");
    const resource = encodeURIComponent(signed.bucket) + "/" + components.map(encodeURIComponent).join("/");
    aborted();
    onStatus("Enviando " + file.name + " para a biblioteca…");
    const uploaded = await fetch(project.origin + "/storage/v1/object/upload/sign/" + resource + "?token=" + encodeURIComponent(signed.token), {method:"PUT",headers:{"Content-Type":file.type,"x-upsert":"false"},body:file,signal});
    if (!uploaded.ok) throw Error("Falha no envio (HTTP " + uploaded.status + ").");
    return {src:project.origin + "/storage/v1/object/public/" + resource,...info};
  }
  window.BobStudioAssetUpload = Object.freeze({MAX_BYTES,TYPES,RECOMMENDATION,validate,recommend,upload});
})();
