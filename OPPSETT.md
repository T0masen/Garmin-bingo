# Stegbingo – slik setter du opp spillet

Spillsiden er `spill.html`. Den virker med en gang som **demo** (alt lagres bare i nettleseren, med testspillere).
For at venner skal kunne spille sammen, trenger siden en liten database. Vi bruker **Supabase** (gratisplanen).

## 1. Last opp filene til GitHub

Last opp alle filene i zip-en til roten av repoet `Garmin-bingo` (Add file → Upload files), og erstatt de gamle.
Sjekk etterpå at ingen filnavn har fått « (1)» på slutten.

Nye filer: `spill.html`, `spill.css`, `spill.js`, `regler.js`, `lager.js`, `config.js`, `stegbingo.sql`, `OPPSETT.md`.
Endret: `index.html` (lenke til spillet). `privacy.html` og `style.css` er uendret.

Nå virker demoen på https://t0masen.github.io/Garmin-bingo/spill.html

## 2. Lag databasen (ca. 10 minutter, gratis)

1. Gå til https://supabase.com og logg inn (f.eks. med GitHub-kontoen T0masen).
2. **New project**. Navn: `stegbingo`. Velg et databasepassord (du trenger det ikke i nettsiden).
   Region: **Europe (Stockholm eller Frankfurt)**, så dataene ligger i EU.
3. Når prosjektet er klart: **SQL Editor → New query**. Lim inn hele innholdet i `stegbingo.sql` og trykk **Run**.
   Det skal stå «Success. No rows returned».
4. Gå til **Project Settings → API Keys** (eller **Connect**) og kopier:
   - **Project URL** (ser ut som `https://abcdefghijkl.supabase.co`)
   - **Publishable key** (begynner med `sb_publishable_`). Bruk ALDRI «secret»-nøkkelen.

## 3. Koble nettsiden til databasen

Åpne `config.js` i GitHub (blyanten for å redigere), fyll inn de to verdiene og trykk **Commit changes**:

```js
window.STEGBINGO_CONFIG = {
  supabaseUrl: 'https://abcdefghijkl.supabase.co',
  supabaseNokkel: 'sb_publishable_...'
};
```

Etter et minutt eller to er flerspiller på. Demoen finnes fortsatt på `spill.html?demo=1`.

## Greit å vite

- **Pause etter 7 dager uten bruk:** Gratisprosjekter i Supabase settes på pause hvis ingen bruker dem på en uke.
  Data blir ikke slettet. Du får en e-post, og trykker «Resume project» i Supabase før neste spill.
- **Sletting:** Spill slettes automatisk 90 dager etter at de sluttet (som lovet i personvernerklæringen).
  Spillere kan melde seg ut i spillet, og da slettes tallene deres med en gang.
  Ber noen om sletting på e-post, kan du slette i Supabase under **Table Editor → spiller**.
- **Sikkerhet:** Nettsiden får ikke lese tabellene direkte. Man må ha invitasjonslenken for å se et spill,
  og sin egen personlige lenke for å endre egne tall.
- **Garmin (steg 4):** Garmin-tall skal lagres i samme tabell (`dagsdata`, kilde = `garmin`), så spillet trenger ikke bygges om.
