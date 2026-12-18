# status-page

En statussida över vad som väntar på mig: mina egna PR:er där någon väntar på mitt svar eller som är godkända men inte mergade, Linear-ärenden som väntar på min review, och vad mina Orca-bottar senast skrev.

- **Väntar på mitt svar:** mina öppna PR:er där någon begärt ändringar efter min senaste commit eller kommentar, där en olöst tråd har sista ordet från någon annan eller där det kommit nya kommentarer.
- **Godkända, ej mergade:** mina öppna PR:er som är godkända, med konflikt och CI-status.
- **Att granska:** Linear-ärenden i `LINEAR_TEAM_KEY` med statusen `LINEAR_STATE_NAME`, valfritt bara de som skapats av eller tilldelats `LINEAR_PEOPLE`.
- **Bottar** (mindre, under flikarna): det Orca-bottarna Standup och Sentry-förklarare senast skrev, läst från `BOTS_DIR`. PR-vakt visar live-status från GitHub för alla mina öppna PR:er (CI med namn på fallerande checks, konflikt, review, olösta trådar) med bottens senaste anteckning under varje PR. Röd prick om en bott inte körts enligt schemat.

Mina commits räknas bara om commit-mejlen är kopplad till mitt GitHub-konto, och med tiden jag skrev eller amendade dem, inte när de pushades.

Varje flik har en färg efter antal: 0 grön, 1–3 gul, 4–7 orange, 8 eller fler röd. Ikonen i webbläsarfliken får den värsta färgen.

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
4. Storage → Directory Mount: källa `/home/stefan/.orca/bots`, mål `/bots`, skrivskyddad.
5. Cloudflare: A-post `status` → serverns IP. Är posten proxad (orange moln): SSL/TLS-läget måste vara Full (strict).
