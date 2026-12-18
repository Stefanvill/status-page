# status-page

En sida som visar vad som väntar på mig: PR:er där jag är begärd som granskare, mina egna PR:er där någon väntar på mitt svar, och Linear-ärenden i en viss status.

- **Väntar på mitt svar:** mina öppna PR:er där någon begärt ändringar efter min senaste commit eller kommentar, där en olöst tråd har sista ordet från någon annan, där det kommit nya kommentarer, eller som är godkända och väntar på att mergas.
- **Jag är begärd som granskare:** öppna PR:er med `review-requested:<GITHUB_LOGIN>`.
- **Linear:** ärenden i `LINEAR_TEAM_KEY` med statusen `LINEAR_STATE_NAME`, valfritt bara de som skapats av eller tilldelats `LINEAR_PEOPLE`.

Mina commits räknas bara om commit-mejlen är kopplad till mitt GitHub-konto, och med tiden jag skrev eller amendade dem, inte när de pushades.

Sidan hämtar om var `REFRESH_SECONDS` (minst 30) och laddar om sig själv varje minut. Den kräver lösenord (Basic auth, valfritt användarnamn). `/healthz` är öppen.

## Köra lokalt

```
cp .env.example .env   # fyll i
node --env-file=.env src/server.js
npm test
```

Inga beroenden, bara Node 22.

## Driftsätta i Coolify

1. New Resource → Public Repository → `https://github.com/Stefanvill/status-page`, branch `main`, Build Pack: Dockerfile, port 3000.
2. Domän: `https://status.stenhager.com`.
3. Miljövariabler enligt `.env.example`.
4. Cloudflare: A-post `status` → serverns IP. Är posten proxad (orange moln): SSL/TLS-läget måste vara Full (strict).
