/* Stegbingo – spillregler. Brukes både av nettsiden og av demo-lageret.
   Samme formler finnes i stegbingo.sql (sb_kost), så de må endres begge steder. */
(function (root) {
  'use strict';

  var ANTALL = { // steg, int, km, dagsmal, kapp
    3: { steg: 3, int: 2, km: 2, dagsmal: 1, kapp: 1, friMidt: true },
    4: { steg: 5, int: 4, km: 4, dagsmal: 2, kapp: 2, friMidt: false },
    5: { steg: 7, int: 6, km: 6, dagsmal: 5, kapp: 3, friMidt: true }
  };
  var PROSENT = { steg: [40, 75, 125], int: [50, 100, 200], km: [40, 80, 170] };
  var LENGDE = { sprint: 3, uke: 7 };
  var KAPP_LAAS_MS = 6 * 3600 * 1000;
  var RESULTAT_LAAS_MS = 12 * 3600 * 1000;
  var DAGSEKV = { steg: 8000, km: 6, int: 20 };
  var STANDARD_MAL = { steg: 8000, int: 150 };
  var MONSTER_NAVN = {
    rad: 'En rad', kolonne: 'En kolonne', diagonal: 'En diagonal',
    hjorner: 'Fire hjørner', midten: 'Midten', ramme: 'Hele rammen'
  };

  function blandet(liste, rnd) {
    var a = liste.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function nivaer(antall, rnd) {
    var ut = [];
    for (var i = 0; i < antall; i++) ut.push(i % 3);
    return blandet(ut, rnd);
  }

  /* Lager rutene for et nytt brett. */
  function lagBrett(n, rnd) {
    rnd = rnd || Math.random;
    var a = ANTALL[n];
    if (!a) throw new Error('Ugyldig brettstørrelse');
    var alle = [];
    for (var i = 0; i < n * n; i++) alle.push(i);
    var friPos = a.friMidt ? Math.floor(n * n / 2) : alle[Math.floor(rnd() * alle.length)];
    var ledige = blandet(alle.filter(function (p) { return p !== friPos; }), rnd);
    var ruter = [{ pos: friPos, type: 'fri', niva: 0, kapp: false }];
    var k = 0;
    ['steg', 'int', 'km'].forEach(function (type) {
      nivaer(a[type], rnd).forEach(function (niva) {
        ruter.push({ pos: ledige[k++], type: type, niva: niva, kapp: false });
      });
    });
    for (var d = 0; d < a.dagsmal; d++) {
      ruter.push({ pos: ledige[k++], type: 'dagsmal', niva: d % 2, kapp: false }); // 0 = steg, 1 = int
    }
    var kandidater = blandet(ruter.filter(function (r) {
      return r.type === 'steg' || r.type === 'int' || r.type === 'km';
    }), rnd);
    for (var c = 0; c < a.kapp; c++) kandidater[c].kapp = true;
    ruter.sort(function (x, y) { return x.pos - y.pos; });
    return ruter;
  }

  function monsterTyper(lengde) {
    var t = ['rad', 'kolonne', 'diagonal', 'hjorner', 'midten'];
    if (lengde === 'uke') t.push('ramme');
    return t;
  }

  /* Lager et mønster. type kan være 'tilfeldig'. */
  function lagMonster(type, n, lengde, rnd) {
    rnd = rnd || Math.random;
    if (!type || type === 'tilfeldig') {
      var t = monsterTyper(lengde);
      type = t[Math.floor(rnd() * t.length)];
    }
    var celler = [], i, indeks = null;
    if (type === 'rad') {
      indeks = Math.floor(rnd() * n);
      for (i = 0; i < n; i++) celler.push(indeks * n + i);
    } else if (type === 'kolonne') {
      indeks = Math.floor(rnd() * n);
      for (i = 0; i < n; i++) celler.push(i * n + indeks);
    } else if (type === 'diagonal') {
      indeks = rnd() < 0.5 ? 0 : 1;
      for (i = 0; i < n; i++) celler.push(indeks === 0 ? i * n + i : i * n + (n - 1 - i));
    } else if (type === 'hjorner') {
      celler = [0, n - 1, n * (n - 1), n * n - 1];
    } else if (type === 'midten') {
      if (n === 4) celler = [5, 6, 9, 10];
      else { var m = Math.floor(n * n / 2); celler = [m - n, m - 1, m, m + 1, m + n]; }
    } else if (type === 'ramme') {
      for (i = 0; i < n * n; i++) {
        var r = Math.floor(i / n), c = i % n;
        if (r === 0 || c === 0 || r === n - 1 || c === n - 1) celler.push(i);
      }
    } else throw new Error('Ukjent mønster');
    celler.sort(function (a, b) { return a - b; });
    return { type: type, indeks: indeks, celler: celler };
  }

  function monsterTekst(m) {
    if (!m) return '';
    if (m.type === 'rad') return 'Rad ' + (m.indeks + 1) + ' (fra toppen)';
    if (m.type === 'kolonne') return 'Kolonne ' + (m.indeks + 1) + ' (fra venstre)';
    if (m.type === 'diagonal') return m.indeks === 0 ? 'Diagonalen fra øverst til venstre' : 'Diagonalen fra øverst til høyre';
    return MONSTER_NAVN[m.type] || m.type;
  }

  /* Kostnad for en rute for en bestemt spiller. Heltallsregning så resultatet blir likt i SQL. */
  function kost(rute, spiller) {
    var sm = spiller.stegmal || STANDARD_MAL.steg, im = spiller.intmal || STANDARD_MAL.int;
    var p;
    if (rute.type === 'steg') { p = PROSENT.steg[rute.niva]; return { konto: 'steg', belop: Math.max(500, Math.round(sm * p / 50000) * 500) }; }
    if (rute.type === 'int') { p = PROSENT.int[rute.niva]; return { konto: 'int', belop: Math.max(5, Math.floor(im * p / 3500) * 5) }; }
    if (rute.type === 'km') { p = PROSENT.km[rute.niva]; return { konto: 'km', belop: Math.max(1, Math.round(sm * 75 * p / 1e7)) }; }
    if (rute.type === 'dagsmal') {
      if (rute.niva === 0) return { konto: 'steg', belop: Math.max(500, Math.round(sm * 150 / 50000) * 500), terskel: true };
      return { konto: 'int', belop: Math.max(5, Math.floor(im * 150 / 3500) * 5), terskel: true };
    }
    return { konto: null, belop: 0 };
  }

  /* ---------- Datoer og tid ---------- */
  function datoPluss(dato, dager) {
    var d = new Date(dato + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + dager);
    return d.toISOString().slice(0, 10);
  }
  function sluttDato(startdato, lengde) { return datoPluss(startdato, LENGDE[lengde] - 1); }

  /* Dato (YYYY-MM-DD) i en tidssone for et tidspunkt. */
  function datoI(tid, tidssone) {
    var f = new Intl.DateTimeFormat('en-CA', { timeZone: tidssone, year: 'numeric', month: '2-digit', day: '2-digit' });
    return f.format(new Date(tid));
  }
  /* Tidspunkt (ms) for midnatt på en dato i en tidssone. */
  function midnatt(dato, tidssone) {
    var gjett = Date.parse(dato + 'T00:00:00Z');
    for (var i = 0; i < 3; i++) {
      var f = new Intl.DateTimeFormat('en-GB', { timeZone: tidssone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      var del = {};
      f.formatToParts(new Date(gjett)).forEach(function (p) { del[p.type] = p.value; });
      var somUtc = Date.UTC(+del.year, +del.month - 1, +del.day, +del.hour, +del.minute, +del.second);
      var onsket = Date.parse(dato + 'T00:00:00Z');
      gjett += onsket - somUtc;
    }
    return gjett;
  }
  function tider(spill) {
    var start = midnatt(spill.startdato, spill.tidssone);
    var slutt = midnatt(datoPluss(spill.sluttdato, 1), spill.tidssone);
    return { start: start, slutt: slutt, laas: slutt + RESULTAT_LAAS_MS };
  }
  function status(spill, naa) {
    var t = tider(spill);
    if (naa < t.start) return 'venter';
    if (naa < t.slutt) return 'aktiv';
    if (naa < t.laas) return 'etterspill';
    return 'ferdig';
  }
  function kanKrysse(spill, naa) { var s = status(spill, naa); return s === 'aktiv' || s === 'etterspill'; }
  function spilldager(spill) {
    var d = [], x = spill.startdato;
    while (x <= spill.sluttdato) { d.push(x); x = datoPluss(x, 1); }
    return d;
  }

  /* ---------- Saldo, avkryssing og vinner ---------- */
  function saldo(tilstand, spillerId) {
    var s = { steg: 0, int: 0, km: 0 };
    var sp = tilstand.spill;
    tilstand.dagsdata.forEach(function (d) {
      if (d.spiller_id !== spillerId || d.dato < sp.startdato || d.dato > sp.sluttdato) return;
      s.steg += Number(d.steg) || 0; s.int += Number(d.intmin) || 0; s.km += Number(d.km) || 0;
    });
    tilstand.avkryssinger.forEach(function (a) {
      if (a.spiller_id === spillerId && a.konto) s[a.konto] -= Number(a.belop) || 0;
    });
    s.km = Math.round(s.km * 100) / 100;
    return s;
  }

  function finnRute(tilstand, pos) {
    for (var i = 0; i < tilstand.ruter.length; i++) if (tilstand.ruter[i].pos === pos) return tilstand.ruter[i];
    return null;
  }
  function finnSpiller(tilstand, id) {
    for (var i = 0; i < tilstand.spillere.length; i++) if (tilstand.spillere[i].id === id) return tilstand.spillere[i];
    return null;
  }

  /* Første avkryssing av en kapp-rute, og når låsen går ut. */
  function kappLaas(tilstand, pos) {
    if (!tilstand.spill.kapplaas) return null;
    var forste = null;
    tilstand.avkryssinger.forEach(function (a) {
      if (a.pos === pos && (!forste || Date.parse(a.tid) < Date.parse(forste.tid))) forste = a;
    });
    if (!forste) return null;
    return { spiller_id: forste.spiller_id, til: Date.parse(forste.tid) + KAPP_LAAS_MS };
  }

  /* Sjekker om spilleren kan krysse av ruten nå. Returnerer null hvis ok, ellers en feilmelding. */
  function kryssHindring(tilstand, spillerId, pos, naa) {
    var sp = finnSpiller(tilstand, spillerId);
    var rute = finnRute(tilstand, pos);
    if (!sp || !rute) return 'Fant ikke ruten eller spilleren.';
    if (!kanKrysse(tilstand.spill, naa)) {
      return status(tilstand.spill, naa) === 'venter' ? 'Spillet har ikke startet ennå.' : 'Spillet er ferdig.';
    }
    if (rute.type === 'fri') return 'Fri-ruten er allerede din.';
    if (rute.type === 'dagsmal') return 'Dagsmål-ruter krysses av automatisk når du når grensen på én dag.';
    for (var i = 0; i < tilstand.avkryssinger.length; i++) {
      var a = tilstand.avkryssinger[i];
      if (a.spiller_id === spillerId && a.pos === pos) return 'Du har allerede krysset av denne ruten.';
    }
    if (rute.kapp) {
      var l = kappLaas(tilstand, pos);
      if (l && l.spiller_id !== spillerId && naa < l.til) return 'Kapp-ruten er låst til ' + klokke(l.til, tilstand.spill.tidssone) + '.';
    }
    var k = kost(rute, sp), s = saldo(tilstand, spillerId);
    if (s[k.konto] + 1e-9 < k.belop) return 'Du har ikke nok på kontoen ennå.';
    return null;
  }

  /* Dagsmål-ruter spilleren har nådd, men ikke fått krysset av ennå. */
  function nyeDagsmal(tilstand, spillerId) {
    var sp = finnSpiller(tilstand, spillerId), ut = [];
    tilstand.ruter.forEach(function (r) {
      if (r.type !== 'dagsmal') return;
      var har = tilstand.avkryssinger.some(function (a) { return a.spiller_id === spillerId && a.pos === r.pos; });
      if (har) return;
      var k = kost(r, sp);
      var naadd = tilstand.dagsdata.some(function (d) {
        if (d.spiller_id !== spillerId || d.dato < tilstand.spill.startdato || d.dato > tilstand.spill.sluttdato) return false;
        return (k.konto === 'steg' ? Number(d.steg) : Number(d.intmin)) >= k.belop;
      });
      if (naadd) ut.push(r.pos);
    });
    return ut;
  }

  function mineRuter(tilstand, spillerId) {
    var m = {};
    tilstand.ruter.forEach(function (r) { if (r.type === 'fri') m[r.pos] = tider(tilstand.spill).start; });
    tilstand.avkryssinger.forEach(function (a) { if (a.spiller_id === spillerId) m[a.pos] = Date.parse(a.tid); });
    return m;
  }

  function dagsekvivalent(s) {
    return Math.max(0, s.steg) / DAGSEKV.steg + Math.max(0, s.km) / DAGSEKV.km + Math.max(0, s.int) / DAGSEKV.int;
  }

  /* Stilling for alle spillere, sortert med vinneren først. */
  function stilling(tilstand) {
    var celler = tilstand.spill.monster.celler;
    var rader = tilstand.spillere.map(function (sp) {
      var m = mineRuter(tilstand, sp.id);
      var iMonster = celler.filter(function (c) { return m[c] !== undefined; }).length;
      var fullfort = iMonster === celler.length ? Math.max.apply(null, celler.map(function (c) { return m[c]; })) : null;
      var tot = { steg: 0, int: 0, km: 0 };
      tilstand.dagsdata.forEach(function (d) {
        if (d.spiller_id !== sp.id || d.dato < tilstand.spill.startdato || d.dato > tilstand.spill.sluttdato) return;
        tot.steg += Number(d.steg) || 0; tot.int += Number(d.intmin) || 0; tot.km += Number(d.km) || 0;
      });
      var s = saldo(tilstand, sp.id);
      return {
        spiller: sp, iMonster: iMonster, avMonster: celler.length, ruter: Object.keys(m).length,
        fullfort: fullfort, saldo: s, dagsekv: dagsekvivalent(s), totalt: tot
      };
    });
    rader.sort(function (a, b) {
      if (a.fullfort !== null || b.fullfort !== null) {
        if (a.fullfort === null) return 1;
        if (b.fullfort === null) return -1;
        return a.fullfort - b.fullfort;
      }
      if (b.ruter !== a.ruter) return b.ruter - a.ruter;
      return b.dagsekv - a.dagsekv;
    });
    return rader;
  }

  /* Billigste rute i mønsteret spilleren har råd til nå (for «auto-kryss»). */
  function billigsteIMonster(tilstand, spillerId, naa) {
    var sp = finnSpiller(tilstand, spillerId), best = null, s = saldo(tilstand, spillerId);
    tilstand.spill.monster.celler.forEach(function (pos) {
      if (kryssHindring(tilstand, spillerId, pos, naa)) return;
      var k = kost(finnRute(tilstand, pos), sp);
      var andel = k.belop / Math.max(1e-9, s[k.konto]);
      if (!best || andel < best.andel) best = { pos: pos, andel: andel };
    });
    return best ? best.pos : null;
  }

  function klokke(ms, tidssone) {
    return new Intl.DateTimeFormat('nb-NO', { timeZone: tidssone, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));
  }

  var Regler = {
    ANTALL: ANTALL, LENGDE: LENGDE, KAPP_LAAS_MS: KAPP_LAAS_MS, RESULTAT_LAAS_MS: RESULTAT_LAAS_MS,
    STANDARD_MAL: STANDARD_MAL, MONSTER_NAVN: MONSTER_NAVN,
    lagBrett: lagBrett, lagMonster: lagMonster, monsterTyper: monsterTyper, monsterTekst: monsterTekst,
    kost: kost, datoPluss: datoPluss, sluttDato: sluttDato, datoI: datoI, midnatt: midnatt, tider: tider,
    status: status, kanKrysse: kanKrysse, spilldager: spilldager, saldo: saldo, finnRute: finnRute,
    finnSpiller: finnSpiller, kappLaas: kappLaas, kryssHindring: kryssHindring, nyeDagsmal: nyeDagsmal,
    mineRuter: mineRuter, stilling: stilling, billigsteIMonster: billigsteIMonster, klokke: klokke,
    dagsekvivalent: dagsekvivalent
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Regler;
  else root.Regler = Regler;
})(this);
