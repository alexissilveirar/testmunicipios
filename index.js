const express = require("express");
const crypto  = require("crypto");
const data    = require("./data.json");

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Meta requiere que el body llegue como Buffer para verificar la firma ──────
app.use(express.json({
  verify: (req, _res, buf) => { req.rawBody = buf; }
}));

// ── Verificación de firma HMAC (requerida por Meta en producción) ─────────────
function verifySignature(req) {
  const secret = process.env.FLOW_SECRET;
  if (!secret) return true; // omitir en desarrollo local

  const signature = req.headers["x-hub-signature-256"];
  if (!signature) return false;

  const expected = "sha256=" + crypto
    .createHmac("sha256", secret)
    .update(req.rawBody)
    .digest("hex");

  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expected)
  );
}

// ── Health check ──────────────────────────────────────────────────────────────
app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "WhatsApp Flow Data API" });
});

// ── Endpoint principal que Meta llama ─────────────────────────────────────────
app.post("/flow", (req, res) => {
  // 1. Verificar firma
  if (!verifySignature(req)) {
    console.warn("Firma inválida");
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { version, action, screen, data: payload } = req.body;

  console.log(`[${new Date().toISOString()}] action=${action} screen=${screen}`);
  console.log("payload:", JSON.stringify(payload));

  // 2. Meta envía INIT al abrir el flow — responder con datos iniciales
  if (action === "INIT") {
    return res.json({
      version,
      screen: "ESTADO",
      data: {}
    });
  }

  // 3. data_exchange — según la pantalla actual, devolver datos para la siguiente
  if (action === "data_exchange") {

    // ESTADO → devolver municipios del estado seleccionado
    if (screen === "ESTADO") {
      const estadoId = payload?.estado_id;
      const entry    = data[estadoId];

      if (!entry) {
        return res.status(400).json({ error: `Estado no encontrado: ${estadoId}` });
      }

      return res.json({
        version,
        screen: "MUNICIPIO",
        data: {
          estado_nombre: entry.estado_nombre,
          estado_id:     estadoId,
          municipios:    entry.municipios
        }
      });
    }

    // MUNICIPIO → devolver localidades del municipio seleccionado
    if (screen === "MUNICIPIO") {
      const municipioId = payload?.municipio_id;
      const entry       = data[municipioId];

      if (!entry) {
        return res.status(400).json({ error: `Municipio no encontrado: ${municipioId}` });
      }

      return res.json({
        version,
        screen: "LOCALIDAD",
        data: {
          estado_nombre:    entry.estado_nombre,
          municipio_nombre: entry.municipio_nombre,
          estado_id:        entry.estado_id,
          municipio_id:     municipioId,
          localidades:      entry.localidades
        }
      });
    }

    // Pantalla no manejada
    return res.status(400).json({ error: `Screen no manejada: ${screen}` });
  }

  // 4. Cualquier otro action no esperado
  return res.status(400).json({ error: `Action desconocida: ${action}` });
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
  console.log(`FLOW_SECRET: ${process.env.FLOW_SECRET ? "configurado ✓" : "no configurado (modo dev)"}`);
});
