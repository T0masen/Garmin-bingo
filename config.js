/* Stegbingo – innstillinger.
   Fyll inn de to verdiene fra Supabase (Project Settings → API / API Keys) for å slå på flerspiller.
   Begge verdiene er laget for å ligge åpent i en nettside. Lim ALDRI inn «secret»- eller «service_role»-nøkkelen her.
   Står feltene tomme, kan siden bare kjøre demo med testspillere. */
window.STEGBINGO_CONFIG = {
  supabaseUrl: '',      // f.eks. 'https://abcdefghijkl.supabase.co'
  supabaseNokkel: ''    // «Publishable key» (sb_publishable_...) eller eldre «anon public»-nøkkel
};
