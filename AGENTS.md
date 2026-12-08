# Klipby

- TypeScript estricto y comillas dobles. Mantén reglas puras, coordinación fuera de React, adaptadores de E/S y contratos Zod versionados. Nunca registres secretos ni textos.
- Usa npm, versiones exactas y un lockfile. Ejecuta lint, typecheck, test (máximo cuatro workers), build y test:e2e para cambios transversales. No solapes Vitest y Cargo. Usa perfiles y datos temporales en pruebas.
- Conserva la atomicidad de operaciones y cursores. Cada proveedor debe pasar el contrato compartido. Revisa docs/seguridad.md antes de cambiar el protocolo.
- De Syntonia (AGENTS.md, ARCHITECTURE.md, docs/design-system.md, theme.css, globals.css, historySearch y ScrollEdgeButton) tomamos separación por responsabilidad, superficies semánticas, Inter local y foco visible. No se encontró CLAUDE.md ni la skill code-design-decisions o engineering-judgment. Aplicamos los criterios del encargo.
