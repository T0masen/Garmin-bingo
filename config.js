/* Stegbingo – innstillinger.
   Fyll inn de to verdiene fra Supabase (Project Settings → API / API Keys) for å slå på flerspiller.
   Begge verdiene er laget for å ligge åpent i en nettside. Lim ALDRI inn «secret»- eller «service_role»-nøkkelen her.
   Står feltene tomme, kan siden bare kjøre demo med testspillere. */
window.STEGBINGO_CONFIG = {
  supabaseUrl: 'https://ipvcluazuwtzipqvgxzi.supabase.co',      // f.eks. 'https://abcdefghijkl.supabase.co'
  supabaseNokkel: 'sb_publishable_i8AaKvaY2AadIM2vHmLoyA_cdf08kPU',    // «Publishable key» (sb_publishable_...) eller eldre «anon public»-nøkkel
  kilder: ['garmin', 'polar', 'fitbit']
};
