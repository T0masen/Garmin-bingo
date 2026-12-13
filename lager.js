/* Stegbingo – lagring. To lagre med samme grensesnitt:
   - SupabaseLager: delt spill mellom venner (krever config.js med Supabase-nøkler)
   - DemoLager: alt lagres bare i denne nettleseren, med testspillere og «spol fram» */
(function (root) {
  'use strict';
  var R = root.Regler;

  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  /* ================= Supabase ================= */
  function SupabaseLager(url, nokkel) {
    this.url = url.replace(/\/+$/, '');
    this.nokkel = nokkel;
    this.demo = false;
  }
  SupabaseLager.prototype.rpc = function (fn, args) {
    var h = { 'Content-Type': 'application/json', apikey: this.nokkel };
    if (/^eyJ/.test(this.nokkel)) h.Authorization = 'Bearer ' + this.nokkel; // eldre «anon»-nøkkel
    return fetch(this.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: h, body: JSON.stringify(args || {}) })
      .then(function (res) {
        return res.text().then(function (t) {
          var data = null;
          try { data = t ? JSON.parse(t) : null; } catch (e) { data = t; }
          if (!res.ok) {
            var msg = (data && data.message) || ('Serverfeil (' + res.status + ')');
            throw new Error(msg);
          }
          return data;
        });
      }, function () { throw new Error('Fikk ikke kontakt med serveren. Sjekk nettet og prøv igjen.'); });
  };
  SupabaseLager.prototype.opprettSpill = function (spill, ruter, vert) {
    return this.rpc('sb_opprett_spill', { p_spill: spill, p_ruter: ruter, p_navn: vert.navn, p_stegmal: vert.stegmal, p_intmal: vert.intmal });
  };
  SupabaseLager.prototype.bliMed = function (spillId, sp) {
    return this.rpc('sb_bli_med', { p_spill_id: spillId, p_navn: sp.navn, p_stegmal: sp.stegmal, p_intmal: sp.intmal });
  };
  SupabaseLager.prototype.hent = function (spillId) {
    return this.rpc('sb_hent_spill', { p_spill_id: spillId }).then(function (t) {
      t.naa = Date.parse(t.naa);
      t.klokkeAvvik = t.naa - Date.now();
      return t;
    });
  };
  SupabaseLager.prototype.endreMal = function (meg, stegmal, intmal) {
    return this.rpc('sb_endre_mal', { p_spiller_id: meg.spiller_id, p_token: meg.token, p_stegmal: stegmal, p_intmal: intmal });
  };
  SupabaseLager.prototype.endreNavn = function (meg, navn) {
    return this.rpc('sb_endre_navn', { p_spiller_id: meg.spiller_id, p_token: meg.token, p_navn: navn });
  };
  SupabaseLager.prototype.lagreDag = function (meg, dag) {
    return this.rpc('sb_lagre_dag', { p_spiller_id: meg.spiller_id, p_token: meg.token, p_dato: dag.dato, p_steg: dag.steg, p_intmin: dag.intmin, p_km: dag.km });
  };
  SupabaseLager.prototype.kryss = function (meg, pos) {
    return this.rpc('sb_kryss', { p_spiller_id: meg.spiller_id, p_token: meg.token, p_pos: pos });
  };
  // Klokke-kilder (garmin, polar, fitbit). Hver kilde har RPC-en sb_<kilde>_start og Edge Function <kilde>-callback.
  SupabaseLager.prototype.kildeStart = function (kilde, meg) {
    var url = this.url;
    return this.rpc('sb_' + kilde + '_start', { p_spiller_id: meg.spiller_id, p_token: meg.token }).then(function (state) {
      return url + '/functions/v1/' + kilde + '-callback?start=' + encodeURIComponent(state);
    });
  };
  SupabaseLager.prototype.kildePost = function (kilde, meg, ekstra) {
    var body = { spiller_id: meg.spiller_id, token: meg.token };
    Object.keys(ekstra).forEach(function (k) { body[k] = ekstra[k]; });
    return fetch(this.url + '/functions/v1/' + kilde + '-callback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) {
        if (!res.ok) throw new Error(d.feil || ('Serverfeil (' + res.status + ')'));
        return d;
      });
    }, function () { throw new Error('Fikk ikke kontakt med serveren. Sjekk nettet og prøv igjen.'); });
  };
  SupabaseLager.prototype.kildeKobleFra = function (kilde, meg) { return this.kildePost(kilde, meg, { koble_fra: true }); };
  SupabaseLager.prototype.kildeOppdater = function (kilde, meg) { return this.kildePost(kilde, meg, { oppdater: true }); };
  SupabaseLager.prototype.garminStart = function (meg) { return this.kildeStart('garmin', meg); };
  SupabaseLager.prototype.garminKobleFra = function (meg) { return this.kildeKobleFra('garmin', meg); };
  // Melder spilleren ut. Kobler først fra klokka (hvis noen), så nøklene hos Garmin/Polar/Google slettes med en gang.
  SupabaseLager.prototype.forlat = function (meg, kilde) {
    var self = this;
    var fra = kilde ? this.kildeKobleFra(kilde, meg).catch(function () { /* slettes uansett av oppryddingen */ }) : Promise.resolve();
    return fra.then(function () { return self.rpc('sb_slett_spiller', { p_spiller_id: meg.spiller_id, p_token: meg.token }); });
  };

  /* ================= Demo (bare i denne nettleseren) ================= */
  var DEMO_NOKKEL = 'stegbingo-demo-v1';
  var BOTTER = [
    { navn: 'Kari (test)', stegmal: 10000, intmal: 150, form: 1.1 },
    { navn: 'Ola (test)', stegmal: 6000, intmal: 100, form: 0.9 },
    { navn: 'Nora (test)', stegmal: 8000, intmal: 200, form: 1.0 }
  ];

  function DemoLager() { this.demo = true; }
  DemoLager.prototype.les = function () {
    try { return JSON.parse(localStorage.getItem(DEMO_NOKKEL)) || { spill: {}, avvik: 0 }; }
    catch (e) { return { spill: {}, avvik: 0 }; }
  };
  DemoLager.prototype.skriv = function (db) { localStorage.setItem(DEMO_NOKKEL, JSON.stringify(db)); };
  DemoLager.prototype.naa = function () { return Date.now() + (this.les().avvik || 0); };
  DemoLager.prototype.iso = function () { return new Date(this.naa()).toISOString(); };
  DemoLager.prototype.endre = function (spillId, fn) {
    var db = this.les(), t = db.spill[spillId];
    if (!t) return Promise.reject(new Error('Fant ikke spillet.'));
    try { var svar = fn(t, db); this.skriv(db); return Promise.resolve(svar); }
    catch (e) { return Promise.reject(e); }
  };
  function sjekkMeg(t, meg) {
    var sp = R.finnSpiller(t, meg.spiller_id);
    if (!sp || sp.token !== meg.token) throw new Error('Ukjent spiller.');
    return sp;
  }
  function sjekkMal(stegmal, intmal) {
    if (!(stegmal >= 4000 && stegmal <= 50000)) throw new Error('Stegmålet må være mellom 4 000 og 50 000.');
    if (!(intmal >= 60 && intmal <= 2000)) throw new Error('Ukemålet for intensitetsminutter må være mellom 60 og 2 000.');
  }

  DemoLager.prototype.opprettSpill = function (spill, ruter, vert) {
    sjekkMal(vert.stegmal, vert.intmal);
    var db = this.les(), id = uuid();
    var sp = { id: uuid(), token: uuid(), navn: vert.navn, stegmal: vert.stegmal, intmal: vert.intmal, er_vert: true, opprettet: this.iso() };
    var s = Object.assign({}, spill, { id: id, opprettet: this.iso() });
    db.spill[id] = { spill: s, ruter: ruter, spillere: [sp], dagsdata: [], avkryssinger: [] };
    this.skriv(db);
    return Promise.resolve({ spill_id: id, spiller_id: sp.id, token: sp.token });
  };
  DemoLager.prototype.bliMed = function (spillId, ny) {
    var self = this;
    sjekkMal(ny.stegmal, ny.intmal);
    return this.endre(spillId, function (t) {
      if (t.spillere.length >= 8) throw new Error('Spillet er fullt (8 spillere).');
      var st = R.status(t.spill, self.naa());
      if (st === 'etterspill' || st === 'ferdig') throw new Error('Spillet er ferdig.');
      var sp = { id: uuid(), token: uuid(), navn: ny.navn, stegmal: ny.stegmal, intmal: ny.intmal, er_vert: false, opprettet: self.iso() };
      t.spillere.push(sp);
      return { spill_id: spillId, spiller_id: sp.id, token: sp.token };
    });
  };
  DemoLager.prototype.hent = function (spillId) {
    var t = this.les().spill[spillId];
    if (!t) return Promise.reject(new Error('Fant ikke spillet. Demospill finnes bare i nettleseren der de ble laget.'));
    var kopi = JSON.parse(JSON.stringify(t));
    kopi.spillere.forEach(function (s) { delete s.token; });
    kopi.naa = this.naa();
    kopi.klokkeAvvik = kopi.naa - Date.now();
    return Promise.resolve(kopi);
  };
  DemoLager.prototype.endreMal = function (meg, stegmal, intmal) {
    var self = this;
    sjekkMal(stegmal, intmal);
    return this.endre(meg.spill_id, function (t) {
      var sp = sjekkMeg(t, meg);
      if (R.status(t.spill, self.naa()) !== 'venter') throw new Error('Målene er låst fordi spillet har startet.');
      sp.stegmal = stegmal; sp.intmal = intmal;
    });
  };
  DemoLager.prototype.endreNavn = function (meg, navn) {
    return this.endre(meg.spill_id, function (t) { sjekkMeg(t, meg).navn = navn; });
  };
  DemoLager.prototype.lagreDag = function (meg, dag) {
    var self = this;
    return this.endre(meg.spill_id, function (t) { sjekkMeg(t, meg); lagreDagI(t, meg.spiller_id, dag, self.naa(), self.iso()); });
  };
  function lagreDagI(t, spillerId, dag, naa, iso) {
    var s = t.spill;
    if (R.status(s, naa) === 'ferdig') throw new Error('Resultatet er låst.');
    if (dag.dato < s.startdato || dag.dato > s.sluttdato) throw new Error('Datoen er utenfor spillet.');
    if (dag.dato > R.datoI(naa, s.tidssone)) throw new Error('Du kan ikke registrere en dag som ikke har kommet ennå.');
    if (!(dag.steg >= 0 && dag.steg <= 150000 && dag.intmin >= 0 && dag.intmin <= 1440 && dag.km >= 0 && dag.km <= 300)) throw new Error('Tallene ser ikke riktige ut.');
    t.dagsdata = t.dagsdata.filter(function (d) { return !(d.spiller_id === spillerId && d.dato === dag.dato); });
    t.dagsdata.push({ spiller_id: spillerId, dato: dag.dato, steg: dag.steg, intmin: dag.intmin, km: Math.round(dag.km * 100) / 100, kilde: 'manuell', oppdatert: iso });
    if (R.kanKrysse(s, naa)) {
      R.nyeDagsmal(t, spillerId).forEach(function (pos) {
        t.avkryssinger.push({ spiller_id: spillerId, pos: pos, tid: iso, belop: 0, konto: null });
      });
    }
  }
  DemoLager.prototype.kryss = function (meg, pos) {
    var self = this;
    return this.endre(meg.spill_id, function (t) { sjekkMeg(t, meg); kryssI(t, meg.spiller_id, pos, self.naa(), self.iso()); });
  };
  function kryssI(t, spillerId, pos, naa, iso) {
    var feil = R.kryssHindring(t, spillerId, pos, naa);
    if (feil) throw new Error(feil);
    var k = R.kost(R.finnRute(t, pos), R.finnSpiller(t, spillerId));
    t.avkryssinger.push({ spiller_id: spillerId, pos: pos, tid: iso, belop: k.belop, konto: k.konto });
  }
  DemoLager.prototype.forlat = function (meg) {
    return this.endre(meg.spill_id, function (t) {
      sjekkMeg(t, meg);
      var id = meg.spiller_id;
      t.spillere = t.spillere.filter(function (s) { return s.id !== id; });
      t.dagsdata = t.dagsdata.filter(function (d) { return d.spiller_id !== id; });
      t.avkryssinger = t.avkryssinger.filter(function (a) { return a.spiller_id !== id; });
    });
  };

  /* --- testdata --- */
  function tilfeldigDag(bot, andel) {
    var f = bot.form * (0.6 + Math.random() * 0.9) * andel;
    var steg = Math.round(bot.stegmal * f / 10) * 10;
    var ekstraKm = Math.random() < 0.3 ? Math.round(Math.random() * 6) : 0;
    return {
      steg: steg,
      intmin: Math.round(bot.intmal / 7 * f * (Math.random() < 0.3 ? 2.5 : 1)),
      km: Math.round((steg * 0.00075 + ekstraKm) * 10) / 10
    };
  }
  function botTur(t, naa, iso, maks) {
    if (!R.kanKrysse(t.spill, naa)) return;
    t.spillere.forEach(function (sp) {
      if (!sp.bot) return;
      for (var i = 0; i < (maks || 1); i++) {
        // testspillerne bommer av og til på mønsteret, så du har en sjanse
        var pos = Math.random() < 0.5 ? R.billigsteIMonster(t, sp.id, naa) : null;
        if (pos === null) {
          // tar en tilfeldig rute utenfor mønsteret av og til
          var mulige = t.ruter.filter(function (r) { return !R.kryssHindring(t, sp.id, r.pos, naa); });
          if (!mulige.length || Math.random() < 0.6) break;
          pos = mulige[Math.floor(Math.random() * mulige.length)].pos;
        }
        kryssI(t, sp.id, pos, naa, iso);
      }
    });
  }
  function fyllBotData(t, naa, iso) {
    var idag = R.datoI(naa, t.spill.tidssone);
    var timer = (naa - R.midnatt(idag, t.spill.tidssone)) / 3600000;
    t.spillere.forEach(function (sp) {
      if (!sp.bot) return;
      R.spilldager(t.spill).forEach(function (dato) {
        if (dato > idag) return;
        var finnes = t.dagsdata.some(function (d) { return d.spiller_id === sp.id && d.dato === dato; });
        if (finnes && dato < idag) return;
        var andel = dato === idag ? Math.min(1, timer / 20) : 1;
        var d = tilfeldigDag(sp, andel);
        d.dato = dato;
        lagreDagI(t, sp.id, d, naa, iso);
      });
    });
  }

  /* Lager et testspill som startet i går, med deg og tre testspillere. */
  DemoLager.prototype.lagTestspill = function (meg, valg) {
    var self = this;
    valg = valg || {};
    var db = this.les(); db.avvik = 0; this.skriv(db);
    var naa = this.naa(), tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Oslo';
    var lengde = valg.lengde || 'sprint', n = valg.storrelse || 4;
    var start = R.datoPluss(R.datoI(naa, tz), -1);
    var spill = {
      navn: 'Testspill', lengde: lengde, storrelse: n, kapplaas: true,
      monster: R.lagMonster('tilfeldig', n, lengde), startdato: start, sluttdato: R.sluttDato(start, lengde), tidssone: tz
    };
    return this.opprettSpill(spill, R.lagBrett(n), meg).then(function (svar) {
      return self.endre(svar.spill_id, function (t) {
        var iso = self.iso();
        BOTTER.forEach(function (b) {
          t.spillere.push({ id: uuid(), token: uuid(), navn: b.navn, stegmal: b.stegmal, intmal: b.intmal, form: b.form, bot: true, er_vert: false, opprettet: iso });
        });
        // Dine tall for i går, så du har noe å bruke
        var dDeg = tilfeldigDag({ stegmal: meg.stegmal, intmal: meg.intmal, form: 1 }, 1);
        dDeg.dato = start;
        lagreDagI(t, svar.spiller_id, dDeg, naa, iso);
        fyllBotData(t, naa, iso);
        // Bottene krysset i går ettermiddag, så kapp-låsene deres kan ha gått ut
        var iGaar = new Date(naa - 18 * 3600000).toISOString();
        botTur(t, naa, iGaar, 1);
        return svar;
      });
    });
  };
  /* Flytter demo-klokka fram og lar testspillerne gå og krysse. */
  DemoLager.prototype.spolFram = function (spillId, timer) {
    var db = this.les(); db.avvik = (db.avvik || 0) + timer * 3600000; this.skriv(db);
    var self = this;
    return this.endre(spillId, function (t) {
      var naa = self.naa(), iso = self.iso();
      if (R.status(t.spill, naa) === 'ferdig') return;
      fyllBotData(t, naa, iso);
      botTur(t, naa, iso, timer >= 24 ? 2 : 1);
    });
  };
  DemoLager.prototype.nullstill = function () { localStorage.removeItem(DEMO_NOKKEL); return Promise.resolve(); };

  root.Lager = {
    lag: function (cfg, demo) {
      if (!demo && cfg && cfg.supabaseUrl && cfg.supabaseNokkel) return new SupabaseLager(cfg.supabaseUrl, cfg.supabaseNokkel);
      return new DemoLager();
    },
    harServer: function (cfg) { return !!(cfg && cfg.supabaseUrl && cfg.supabaseNokkel); },
    uuid: uuid
  };
})(this);
