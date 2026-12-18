const path = require("node:path");

module.exports = function registerLegalPages(app, publicDir) {
  const pages = [
    ["/privacy", "privacy"],
    ["/terms", "terms"]
  ];
  for (const [route, directory] of pages) {
    app.get([route, route + "/"], (_req, res) => {
      res.set("Cache-Control", "no-cache, must-revalidate");
      return res.sendFile(path.join(publicDir, directory, "index.html"));
    });
  }
};
