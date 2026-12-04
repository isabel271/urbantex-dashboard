# Servidor del dashboard del equipo

`api/[[path]].js` corre en Cloudflare Pages (rama `equipo`). Cada clic del equipo se guarda como un commit en `data/` de la rama `main`, donde también escriben las tareas automáticas.

Variables en Cloudflare (Settings → Variables and Secrets, tipo Secret): `GITHUB_TOKEN`, `SECRETO`, `CLAVE_COORDINACION`, `CLAVE_YENI`, `CLAVE_DOMINGO`, `CLAVE_GABY`.
