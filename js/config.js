/* Breach · instellingen
   Dit is het enige bestand dat Frank hoeft aan te passen om het spel aan de echte
   back-end te hangen. Zie backend/KOPPELEN-FRANK.md. */
export const CONFIG = {
  // 'lokaal'   = prototype: accounts, scores en aanvragen blijven op dit apparaat.
  // 'supabase' = echt: accounts via Supabase Auth, scores en aanvragen in de database.
  backend: 'lokaal',
  supabaseUrl: '',        // bijvoorbeeld https://abcdefgh.supabase.co
  supabaseAnonKey: '',    // de publieke (anon) sleutel; nooit de service-sleutel

  // Heeft Night Gate een afsprakenpagina, zet het adres dan hier. De knop "Kies zelf een
  // moment" opent die pagina. Leeg = alleen het aanvraagformulier.
  planLink: '',

  // Adres van de privacyverklaring, voor de link bij het aanmaken van een account.
  privacyUrl: '',

  // Op deze dagen staat er een nieuw scenario klaar (0 = zondag, 1 = maandag, ...).
  releaseDagen: [1, 3, 5]
};
