/* Stegbingo – nettsiden for spillet. */
(function () {
  'use strict';
  var R = window.Regler;
  var cfg = window.STEGBINGO_CONFIG || {};
  var app = document.getElementById('app');
  var params = new URLSearchParams(location.search);
  var demo = params.get('demo') === '1' || !Lager.harServer(cfg);
  var lager = Lager.lag(cfg, demo);
  var spillId = params.get('spill');
  var tilstand = null, meg = null, valgtPos = null, melding = null, feil = null, bekreftUt = false;
  var FARGER = ['#0a7cc2', '#e07b00', '#1f9d55', '#8e44ad', '#c0392b', '#16a085', '#d35400', '#2c3e50'];
  var TYPE_NAVN = { steg: 'Steg', int: 'Intensitet', km: 'Distanse', dagsmal: 'Dagsmål', fri: 'Fri' };
  var KONTO_NAVN = { steg: 'steg', int: 'int.min', km: 'km' };
  // Klokker spillerne kan hente tall fra. Hvilke som vises, styres av config.js (kilder: [...]).
  var KILDER = {
    garmin: { navn: 'Garmin', app: 'Garmin Connect', historikk: false, hentNaa: false,
              tid: 'De kommer når klokka synker med telefonen, som regel i løpet av noen minutter.' },
    polar: { navn: 'Polar', app: 'Polar Flow', historikk: true, hentNaa: true,
             tid: 'De kommer når klokka synker med Polar Flow-appen, som regel i løpet av noen minutter.' },
    fitbit: { navn: 'Fitbit / Google Health', app: 'Google Health-appen', historikk: true, hentNaa: false,
              tid: 'Tallene hentes hvert 20. minutt, så det kan ta opptil 20 minutter etter at klokka har synket.' }
  };
  var AKTIVE_KILDER = (Array.isArray(cfg.kilder) ? cfg.kilder : ['garmin']).filter(function (k) { return KILDER[k]; });
  function kildeNavn(k) { return KILDER[k] ? KILDER[k].navn : 'Manuelt'; }
  function kildeListe() {
    var n = AKTIVE_KILDER.map(kildeNavn);
    return n.length > 1 ? n.slice(0, -1).join(', ') + ' eller ' + n[n.length - 1] : (n[0] || 'Garmin');
  }

  /* ---------- små hjelpere ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function tall(x, des) {
    return Number(x || 0).toLocaleString('nb-NO', { maximumFractionDigits: des == null ? 0 : des });
  }
  function naa() { return tilstand ? Date.now() + (tilstand.klokkeAvvik || 0) : Date.now(); }
  function tz() { return tilstand ? tilstand.spill.tidssone : (Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Oslo'); }
  function tid(ms, medDag) {
    var o = { timeZone: tz(), hour: '2-digit', minute: '2-digit' };
    if (medDag) { o.weekday = 'short'; o.day = 'numeric'; o.month = 'short'; }
    return new Intl.DateTimeFormat('nb-NO', o).format(new Date(ms));
  }
  function dagNavn(dato) {
    return new Intl.DateTimeFormat('nb-NO', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(dato + 'T12:00:00Z'));
  }
  function lenke(extra) {
    var u = new URL('spill.html', location.href);
    Object.keys(extra || {}).forEach(function (k) { u.searchParams.set(k, extra[k]); });
    if (demo && lager.demo && Lager.harServer(cfg)) u.searchParams.set('demo', '1');
    return u.toString();
  }
  function ruteTekst(rute, sp) {
    var k = R.kost(rute, sp);
    if (rute.type === 'fri') return 'Fri';
    if (rute.type === 'dagsmal') return tall(k.belop) + ' ' + KONTO_NAVN[k.konto] + ' på én dag';
    return tall(k.belop) + ' ' + KONTO_NAVN[k.konto];
  }
  function initial(navn) { return (navn || '?').trim().charAt(0).toUpperCase(); }
  function farge(id) {
    var i = tilstand.spillere.findIndex(function (s) { return s.id === id; });
    return FARGER[(i < 0 ? 0 : i) % FARGER.length];
  }
  function navnPa(id) { var s = R.finnSpiller(tilstand, id); return s ? s.navn : 'En spiller som har meldt seg ut'; }

  /* ---------- hvem er jeg (lagres i nettleseren) ---------- */
  var MEG_NOKKEL = 'stegbingo-meg-v1';
  function lesMine() { try { return JSON.parse(localStorage.getItem(MEG_NOKKEL)) || {}; } catch (e) { return {}; } }
  function lagreMeg(m, navn) {
    var alle = lesMine();
    alle[m.spill_id] = { spill_id: m.spill_id, spiller_id: m.spiller_id, token: m.token, navn: navn || '', demo: !!lager.demo, lagt: Date.now() };
    localStorage.setItem(MEG_NOKKEL, JSON.stringify(alle));
  }
  function glemMeg(id) { var alle = lesMine(); delete alle[id]; localStorage.setItem(MEG_NOKKEL, JSON.stringify(alle)); }

  // Personlig lenke: ?spill=..&meg=spillerId.token – lagres og fjernes fra adresselinjen.
  if (spillId && params.get('meg')) {
    var deler = params.get('meg').split('.');
    if (deler.length === 2) lagreMeg({ spill_id: spillId, spiller_id: deler[0], token: deler[1] });
    params.delete('meg');
    history.replaceState(null, '', location.pathname + '?' + params.toString());
  }

  // Tilbake fra klokke-innlogging: ?garmin=ok|avbrutt|feil|utlopt (Garmin) eller ?kilde=polar&kobling=ok|...
  // – vis melding og fjern fra adresselinjen.
  var koblingKilde = params.get('garmin') ? 'garmin' : (KILDER[params.get('kilde')] ? params.get('kilde') : null);
  var koblingSvar = params.get('garmin') || params.get('kobling');
  if (params.has('garmin') || params.has('kobling')) {
    params.delete('garmin'); params.delete('kobling'); params.delete('kilde');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : ''));
  }

  /* ---------- start ---------- */
  function visStart() {
    var idag = R.datoI(Date.now(), tz());
    var mine = lesMine(), liste = Object.keys(mine).map(function (k) { return mine[k]; })
      .filter(function (m) { return !!m.demo === !!lager.demo; })
      .sort(function (a, b) { return b.lagt - a.lagt; });
    var h = '';
    if (!Lager.harServer(cfg)) {
      h += '<div class="banner demo"><b>Flerspiller er ikke koblet til ennå.</b> Inntil databasen er satt opp, lagres spill bare i denne nettleseren. Du kan prøve alt med testspillere.</div>';
    } else if (lager.demo) {
      h += '<div class="banner demo"><b>Demo.</b> Spill du lager her lagres bare i denne nettleseren. <a href="spill.html">Gå til ekte spill</a>.</div>';
    }
    if (feil) h += '<div class="feil">' + esc(feil) + '</div>';
    if (liste.length) {
      h += '<div class="card"><h2>Mine spill</h2><ul>' + liste.map(function (m) {
        return '<li><a href="' + esc(lenke({ spill: m.spill_id })) + '">' + esc(m.navn || 'Spill') + '</a></li>';
      }).join('') + '</ul></div>';
    }
    h += '<div class="card"><h2>Prøv med testdata</h2>' +
      '<p>Lager et Sprint-spill som startet i går, med deg og tre testspillere (Kari, Ola og Nora). Du kan spole klokka fram og se hvordan spillet går.</p>' +
      '<div class="knapper"><button id="testspill">Start testspill</button></div></div>';
    h += '<form class="card" id="nytt"><h2>Lag nytt spill</h2>' +
      (lager.demo ? '<p class="hint">Dette spillet lagres bare i denne nettleseren.</p>' : '<p class="hint">Du blir vert og får en lenke du deler med 1–7 venner.</p>') +
      '<label for="f-spillnavn">Navn på spillet</label><input type="text" id="f-spillnavn" maxlength="60" placeholder="F.eks. Jobbgjengen">' +
      '<label for="f-navn">Ditt navn</label><input type="text" id="f-navn" maxlength="40" required>' +
      malFelt(8000, 150) +
      '<label>Lengde</label><div class="valg">' +
      '<label><input type="radio" name="lengde" value="sprint" checked> Sprint, 3 dager</label>' +
      '<label><input type="radio" name="lengde" value="uke"> Uke, 7 dager</label></div>' +
      '<label>Brett</label><div class="valg">' +
      '<label><input type="radio" name="storrelse" value="3"> 3x3 (helg)</label>' +
      '<label><input type="radio" name="storrelse" value="4" checked> 4x4</label>' +
      '<label><input type="radio" name="storrelse" value="5"> 5x5 (sprek)</label></div>' +
      '<div class="rad2"><div><label for="f-monster">Mønster</label><select id="f-monster"></select></div>' +
      '<div><label for="f-start">Startdato</label><input type="date" id="f-start" value="' + idag + '" min="' + idag + '"></div></div>' +
      '<label class="sjekk"><input type="checkbox" id="f-kapp" checked> <span>Kapp-lås: den første som tar en kapp-rute, låser den for de andre i 6 timer</span></label>' +
      '<p class="hint">Spillet starter kl. 00:00 på startdatoen og slutter kl. 23:59 på siste dag. Resultatet låses 12 timer etter slutt.</p>' +
      '<div class="knapper"><button type="submit">Lag spill</button></div></form>';
    app.innerHTML = h;
    fyllMonsterValg();
    app.querySelectorAll('input[name=lengde]').forEach(function (el) { el.onchange = fyllMonsterValg; });
    document.getElementById('testspill').onclick = function () {
      var navn = (document.getElementById('f-navn').value || '').trim() || 'Deg';
      var demoLager = lager.demo ? lager : Lager.lag(cfg, true);
      demoLager.lagTestspill({ navn: navn, stegmal: 8000, intmal: 150 }).then(function (svar) {
        lager = demoLager; demo = true;
        lagreMeg(svar, 'Testspill');
        location.href = new URL('spill.html?demo=1&spill=' + svar.spill_id, location.href).toString();
      }).catch(visFeil);
    };
    document.getElementById('nytt').onsubmit = function (e) {
      e.preventDefault();
      var lengde = app.querySelector('input[name=lengde]:checked').value;
      var n = +app.querySelector('input[name=storrelse]:checked').value;
      var start = document.getElementById('f-start').value || idag;
      var spillnavn = document.getElementById('f-spillnavn').value.trim() || 'Stegbingo';
      var spill = {
        navn: spillnavn, lengde: lengde, storrelse: n, kapplaas: document.getElementById('f-kapp').checked,
        monster: R.lagMonster(document.getElementById('f-monster').value, n, lengde),
        startdato: start, sluttdato: R.sluttDato(start, lengde), tidssone: tz()
      };
      var vert = lesMal();
      vert.navn = document.getElementById('f-navn').value.trim();
      if (!vert.navn) return visFeil(new Error('Skriv inn navnet ditt.'));
      lager.opprettSpill(spill, R.lagBrett(n), vert).then(function (svar) {
        lagreMeg(svar, spillnavn);
        location.href = lenke({ spill: svar.spill_id });
      }).catch(visFeil);
    };
  }
  function fyllMonsterValg() {
    var sel = document.getElementById('f-monster');
    var lengde = app.querySelector('input[name=lengde]:checked').value;
    sel.innerHTML = '<option value="tilfeldig">Tilfeldig</option>' + R.monsterTyper(lengde).map(function (t) {
      return '<option value="' + t + '">' + R.MONSTER_NAVN[t] + '</option>';
    }).join('');
  }
  function malFelt(steg, intm) {
    return '<div class="rad2"><div><label for="f-stegmal">Ditt daglige stegmål</label><input type="number" id="f-stegmal" min="4000" max="50000" step="100" value="' + steg + '"></div>' +
      '<div><label for="f-intmal">Ukemål intensitetsminutter</label><input type="number" id="f-intmal" min="60" max="2000" step="5" value="' + intm + '"></div></div>' +
      '<p class="hint">Du finner målene dine i appen til klokka di (Garmin Connect, Polar Flow eller Google Health/Fitbit). Har du ikke satt mål, bruk 8 000 og 150. Rutene regnes ut fra dine egne mål, så alle konkurrerer på like vilkår.</p>';
  }
  function lesMal() {
    return { stegmal: Math.round(+document.getElementById('f-stegmal').value), intmal: Math.round(+document.getElementById('f-intmal').value) };
  }
  function visFeil(e) {
    feil = (e && e.message) || String(e); melding = null;
    if (tilstand) tegn(); else if (spillId) app.innerHTML = '<div class="feil">' + esc(feil) + '</div><p><a href="' + esc(lenke()) + '">Til forsiden for spill</a></p>';
    else visStart();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- lasting ---------- */
  function last() {
    return lager.hent(spillId).then(function (t) {
      tilstand = t;
      var m = lesMine()[spillId];
      meg = null;
      if (m && R.finnSpiller(t, m.spiller_id)) meg = m;
      if (m && !meg) glemMeg(spillId);
      if (meg && lesMine()[spillId].navn !== t.spill.navn) lagreMeg(meg, t.spill.navn);
      tegn();
    }).catch(visFeil);
  }
  function utfor(p, ok) {
    feil = null;
    return p.then(function () { melding = ok || null; return last(); }).catch(visFeil);
  }

  function tegn() {
    if (!tilstand) return;
    if (!meg) return tegnBliMed();
    tegnSpill();
  }

  /* ---------- bli med ---------- */
  function tegnBliMed() {
    var t = tilstand, s = t.spill, st = R.status(s, naa());
    var h = topp();
    if (feil) h += '<div class="feil">' + esc(feil) + '</div>';
    if (st === 'etterspill' || st === 'ferdig') {
      h += '<div class="card"><p>Spillet er ferdig, så det er for sent å bli med.</p></div>' + stillingKort() + loggKort();
    } else if (t.spillere.length >= 8) {
      h += '<div class="card"><p>Spillet er fullt (8 spillere).</p></div>';
    } else {
      h += '<form class="card" id="bli"><h2>Bli med</h2>' +
        '<p>Med i spillet nå: ' + t.spillere.map(function (p) { return esc(p.navn); }).join(', ') + '.</p>' +
        '<label for="f-navn">Ditt navn</label><input type="text" id="f-navn" maxlength="40" required>' + malFelt(8000, 150) +
        '<p class="hint">' + (lager.demo ? 'Demo: lagres bare i denne nettleseren.' : 'Du trenger en klokke fra ' + esc(kildeListe()) + ': tallene hentes automatisk, og du kobler til etter at du har blitt med. Navnet ditt og tallene dine vises for de andre i dette spillet. Les <a href="privacy.html">personvernerklæringen</a>.') + '</p>' +
        '<div class="knapper"><button type="submit">Bli med</button></div></form>';
    }
    h += '<div class="card"><h2>Brettet</h2>' + brettHtml(null) + '</div>';
    app.innerHTML = h;
    var f = document.getElementById('bli');
    if (f) f.onsubmit = function (e) {
      e.preventDefault();
      var sp = lesMal(); sp.navn = document.getElementById('f-navn').value.trim();
      if (!sp.navn) return visFeil(new Error('Skriv inn navnet ditt.'));
      lager.bliMed(spillId, sp).then(function (svar) {
        lagreMeg(svar, s.navn); melding = 'Velkommen med!'; feil = null; return last();
      }).catch(visFeil);
    };
  }

  /* ---------- toppen ---------- */
  function topp() {
    var s = tilstand.spill, n0 = naa(), st = R.status(s, n0), tt = R.tider(s);
    var dager = R.spilldager(s), idag = R.datoI(n0, s.tidssone);
    var statusTekst = {
      venter: 'Starter ' + tid(tt.start, true),
      aktiv: 'Dag ' + (dager.indexOf(idag) + 1) + ' av ' + dager.length + ' · slutter ' + tid(tt.slutt - 60000, true),
      etterspill: 'Ferdig. Siste tall og avkryssinger til ' + tid(tt.laas, true),
      ferdig: 'Ferdig. Resultatet er låst.'
    }[st];
    var h = '';
    if (lager.demo) {
      h += '<div class="banner demo"><b>Demo</b> · lagres bare i denne nettleseren · demo-klokka: ' + tid(n0, true) +
        '<div class="knapper"><button class="sekundar" data-spol="6">Spol fram 6 timer</button><button class="sekundar" data-spol="24">Spol fram 1 dag</button>' +
        '<a class="knapp sekundar" href="' + esc(lenke()) + '">Nytt spill</a></div></div>';
    }
    h += '<div class="card"><h2>' + esc(s.navn) + '</h2><div class="status">' +
      '<span class="merke">' + (s.lengde === 'uke' ? 'Uke' : 'Sprint') + '</span><span class="merke">' + s.storrelse + 'x' + s.storrelse + '</span>' +
      '<span>' + esc(statusTekst) + '</span></div>' +
      '<p style="margin:.6em 0 0"><b>Mønster:</b> ' + esc(R.monsterTekst(s.monster)) + ' (' + s.monster.celler.length + ' ruter, merket med oransje kant). Først til å fullføre vinner.</p>';
    if (!lager.demo && st !== 'ferdig') {
      h += '<label for="inv">Invitasjonslenke til venner</label><div class="lenke"><input type="text" id="inv" readonly value="' + esc(lenke({ spill: s.id })) + '"><button class="sekundar" data-kopier="inv">Kopier</button></div>';
    }
    h += '</div>';
    var vinner = vinnerTekst();
    if (vinner) h += '<div class="banner vinner">' + vinner + '</div>';
    return h;
  }
  function vinnerTekst() {
    var st = R.status(tilstand.spill, naa()), rader = R.stilling(tilstand);
    if (!rader.length) return '';
    var forst = rader[0];
    if (forst.fullfort !== null) {
      return '🏆 ' + esc(forst.spiller.navn) + ' fullførte mønsteret først (' + esc(tid(forst.fullfort, true)) + ')' + (st === 'ferdig' ? ' og vant!' : '!');
    }
    if (st === 'ferdig') return '🏆 Ingen fullførte mønsteret. ' + esc(forst.spiller.navn) + ' vant med flest ruter.';
    return '';
  }

  /* ---------- brettet ---------- */
  function brettHtml(sp) {
    var t = tilstand, n = t.spill.storrelse, n0 = naa();
    var mine = sp ? R.mineRuter(t, sp.id) : {};
    var celler = t.spill.monster.celler;
    var h = '<div class="brett n' + n + '" style="grid-template-columns:repeat(' + n + ',1fr)">';
    t.ruter.forEach(function (r) {
      var kl = ['rute'];
      if (celler.indexOf(r.pos) >= 0) kl.push('monster');
      var min = mine[r.pos] !== undefined;
      if (min) kl.push('min');
      else if (sp && !R.kryssHindring(t, sp.id, r.pos, n0)) kl.push('kan');
      if (valgtPos === r.pos) kl.push('valgt');
      var verdi = '', type = TYPE_NAVN[r.type];
      if (r.type === 'fri') verdi = '★';
      else if (sp) {
        var k = R.kost(r, sp);
        verdi = tall(k.belop) + (r.type === 'dagsmal' ? ' ' + KONTO_NAVN[k.konto] : '');
        if (r.type === 'dagsmal') type = 'Dagsmål';
        else type = KONTO_NAVN[k.konto];
      } else {
        verdi = ['Lett', 'Middels', 'Hard'][r.niva] || '';
        if (r.type === 'dagsmal') verdi = r.niva === 0 ? 'steg' : 'int.min';
      }
      var kapp = '';
      if (r.kapp) {
        var l = R.kappLaas(t, r.pos);
        kapp = '<span class="kapp" title="Kapp-rute">' + (l && n0 < l.til && (!sp || l.spiller_id !== sp.id) ? '🔒' : '⚡') + '</span>';
      }
      var andre = t.avkryssinger.filter(function (a) { return a.pos === r.pos && (!sp || a.spiller_id !== sp.id); });
      var prikker = andre.length && r.type !== 'fri' ? '<span class="andre">' + andre.map(function (a) {
        return '<span class="prikk" style="background:' + farge(a.spiller_id) + '" title="' + esc(navnPa(a.spiller_id)) + '">' + esc(initial(navnPa(a.spiller_id))) + '</span>';
      }).join('') + '</span>' : '';
      h += '<div class="' + kl.join(' ') + '" data-pos="' + r.pos + '" role="button" tabindex="0" aria-label="' + esc(sp ? ruteTekst(r, sp) : TYPE_NAVN[r.type]) + '">' +
        kapp + '<span class="type">' + esc(type) + '</span><span class="verdi">' + esc(verdi) + '</span>' + prikker + '</div>';
    });
    h += '</div><div class="forklaring"><span><i style="background:#fff6ea;border:2px solid var(--varm)"></i>Mønster</span>' +
      (sp ? '<span><i style="background:var(--accent)"></i>Dine</span><span><i style="box-shadow:inset 0 0 0 2px rgba(31,157,85,.6)"></i>Råd til nå</span>' : '') +
      '<span>⚡ Kapp-rute</span><span>🔒 Låst</span></div>';
    return h;
  }

  function detaljHtml(sp) {
    if (valgtPos === null) return '<div class="detalj hint">Trykk på en rute for å se hva den koster og krysse den av.</div>';
    var t = tilstand, r = R.finnRute(t, valgtPos), n0 = naa();
    var mine = R.mineRuter(t, sp.id);
    var h = '<div class="detalj"><b>' + esc(TYPE_NAVN[r.type]) + ': ' + esc(ruteTekst(r, sp)) + '</b>';
    if (r.kapp) h += ' <span class="merke">⚡ Kapp-rute</span>';
    if (t.spill.monster.celler.indexOf(r.pos) >= 0) h += ' <span class="merke">I mønsteret</span>';
    var andre = t.avkryssinger.filter(function (a) { return a.pos === r.pos && a.spiller_id !== sp.id; });
    if (andre.length) h += '<p class="hint">Tatt av: ' + andre.map(function (a) { return esc(navnPa(a.spiller_id)); }).join(', ') + '</p>';
    if (mine[r.pos] !== undefined) {
      h += '<p>Denne er din.</p>';
    } else if (r.type === 'dagsmal') {
      h += '<p class="hint">Krysses av automatisk den første dagen du når grensen. Koster ingenting.</p>';
    } else {
      var hindring = R.kryssHindring(t, sp.id, r.pos, n0);
      var k = R.kost(r, sp);
      h += '<p class="hint">Trekkes fra ' + KONTO_NAVN[k.konto] + '-kontoen. En avkrysset rute kan ikke angres.</p>';
      if (r.kapp && t.spill.kapplaas) h += '<p class="hint">Den første som tar denne ruten, låser den for de andre i 6 timer.</p>';
      h += hindring ? '<p><b>' + esc(hindring) + '</b></p>' : '<div class="knapper"><button id="kryss">Kryss av for ' + esc(tall(k.belop) + ' ' + KONTO_NAVN[k.konto]) + '</button></div>';
    }
    return h + '</div>';
  }

  /* ---------- hovedvisning ---------- */
  function tegnSpill() {
    var t = tilstand, s = t.spill, sp = R.finnSpiller(t, meg.spiller_id), n0 = naa(), st = R.status(s, n0);
    var saldo = R.saldo(t, sp.id);
    var h = topp();
    if (feil) h += '<div class="feil">' + esc(feil) + '</div>';
    if (melding) h += '<div class="melding">' + esc(melding) + '</div>';
    if (st === 'venter') h += '<div class="banner">Spillet har ikke startet ennå. Du kan endre målene dine fram til start, og dele invitasjonslenken med venner.</div>';

    h += '<div class="kontoer">' + ['steg', 'int', 'km'].map(function (k) {
      return '<div class="konto"><b>' + tall(saldo[k], k === 'km' ? 1 : 0) + '</b><span>' + (k === 'steg' ? 'steg' : k === 'int' ? 'intensitetsminutter' : 'km') + ' å bruke</span></div>';
    }).join('') + '</div>';

    h += '<div class="card">' + brettHtml(sp) + detaljHtml(sp);
    if (R.kanKrysse(s, n0)) {
      var b = R.billigsteIMonster(t, sp.id, n0);
      h += '<div class="knapper"><button class="sekundar" id="auto"' + (b === null ? ' disabled' : '') + '>Kryss billigste rute i mønsteret</button></div>';
    }
    h += '</div>';

    if (!lager.demo && st !== 'ferdig') h += kildeKort(sp);
    // Manuell registrering finnes bare i demoen. I ekte spill kommer alle tall fra klokka.
    if (lager.demo && st !== 'ferdig' && st !== 'venter') h += registrerKort(sp);
    h += stillingKort() + mineDagerKort(sp) + loggKort() + megKort(sp, st);
    app.innerHTML = h;
    kobleHendelser(sp);
  }

  function registrerKort(sp) {
    var t = tilstand, s = t.spill, idag = R.datoI(naa(), s.tidssone);
    var dager = R.spilldager(s).filter(function (d) { return d <= idag; });
    var valgt = dager.indexOf(sisteDato) >= 0 ? sisteDato : dager[dager.length - 1];
    var finnes = t.dagsdata.filter(function (d) { return d.spiller_id === sp.id && d.dato === valgt; })[0];
    return '<form class="card" id="reg"><h2>Registrer dagen</h2>' +
      '<p class="hint">Skriv inn totalen for dagen fra Garmin Connect. Du kan rette senere: ny verdi erstatter den gamle for samme dag.</p>' +
      '<label for="r-dato">Dag</label><select id="r-dato">' + dager.map(function (d) {
        return '<option value="' + d + '"' + (d === valgt ? ' selected' : '') + '>' + esc(dagNavn(d)) + (d === idag ? ' (i dag)' : '') + '</option>';
      }).join('') + '</select>' +
      '<div class="rad3"><div><label for="r-steg">Steg</label><input type="number" id="r-steg" min="0" max="150000" inputmode="numeric" value="' + (finnes ? finnes.steg : '') + '"></div>' +
      '<div><label for="r-int">Int.min</label><input type="number" id="r-int" min="0" max="1440" inputmode="numeric" value="' + (finnes ? finnes.intmin : '') + '"></div>' +
      '<div><label for="r-km">Km</label><input type="text" id="r-km" inputmode="decimal" placeholder="0,0" value="' + (finnes ? String(finnes.km).replace('.', ',') : '') + '"></div></div>' +
      '<p class="hint">Intensitetsminutter som Garmin viser dem (harde minutter teller dobbelt). Km er total distanse for dagen.</p>' +
      '<div class="knapper"><button type="submit">Lagre</button></div></form>';
  }
  var sisteDato = null;

  function kildeKort(sp) {
    var k = sp.kilde || (sp.garmin ? 'garmin' : null);
    if (k && KILDER[k]) {
      var ki = KILDER[k];
      return '<div class="card"><h2>' + esc(ki.navn) + ' ✓</h2><p>Tallene dine hentes automatisk fra ' + esc(ki.app) + '. ' + esc(ki.tid) + '</p>' +
        '<div class="knapper">' + (ki.hentNaa ? '<button class="sekundar" id="k-hent" data-kilde="' + k + '">Hent tall fra ' + esc(ki.navn) + ' nå</button>' : '') +
        '<button class="sekundar" id="k-fra" data-kilde="' + k + '">Koble fra ' + esc(ki.navn) + '</button></div></div>';
    }
    var medHist = AKTIVE_KILDER.filter(function (x) { return KILDER[x].historikk; }).map(kildeNavn);
    return '<div class="card viktig"><h2>Koble til klokka di</h2><p><b>Du må koble til klokka for å få tall i spillet.</b> ' +
      'Steg, intensitetsminutter og distanse hentes automatisk. Velg den du bruker:</p>' +
      '<div class="knapper">' + AKTIVE_KILDER.map(function (k) {
        return '<button data-koble="' + k + '">Koble til ' + esc(KILDER[k].navn) + '</button>';
      }).join('') + '</div>' +
      (AKTIVE_KILDER.indexOf('garmin') >= 0 ? '<p class="hint">Garmin sender bare tall fra dagen du kobler til og framover, så koble til før spillet starter.' +
        (medHist.length ? ' ' + esc(medHist.join(' og ')) + ' henter også dagene i spillet fra før du koblet til.' : '') + '</p>' : '') +
      '<p class="hint">Du godkjenner på klokkeprodusentens egen side, og vi får aldri passordet ditt. Les <a href="privacy.html">personvernerklæringen</a>.</p></div>';
  }

  function stillingKort() {
    var t = tilstand, rader = R.stilling(t);
    return '<div class="card"><h2>Stillingen</h2><div class="tabell"><table><tr><th></th><th>Spiller</th><th>Mønster</th><th>Ruter</th><th>Steg</th><th>Int.min</th><th>Km</th><th title="Daglig stegmål / ukemål intensitetsminutter">Mål</th></tr>' +
      rader.map(function (r, i) {
        return '<tr><td>' + (i + 1) + '</td><td><span class="prikk" style="background:' + farge(r.spiller.id) + '">' + esc(initial(r.spiller.navn)) + '</span> ' + esc(r.spiller.navn) +
          (meg && r.spiller.id === meg.spiller_id ? ' (deg)' : '') + (r.fullfort !== null ? ' 🏆' : '') +
          (!lager.demo && !r.spiller.garmin && !r.spiller.kilde ? ' <span class="hint" title="Ikke koblet til en klokke">(uten klokke)</span>' : '') + '</td>' +
          '<td>' + r.iMonster + '/' + r.avMonster + '</td><td>' + r.ruter + '</td><td>' + tall(r.totalt.steg) + '</td><td>' + tall(r.totalt.int) + '</td><td>' + tall(r.totalt.km, 1) + '</td><td>' + tall(r.spiller.stegmal) + ' / ' + tall(r.spiller.intmal) + '</td></tr>';
      }).join('') + '</table></div>' +
      '<p class="hint">Steg, int.min og km er totalt i spillet. Fullfører ingen mønsteret, vinner den med flest ruter, og deretter den med mest ubrukt saldo. Rutene koster en andel av hver spillers eget mål, så sjekk at målene virker rimelige.</p></div>';
  }

  function mineDagerKort(sp) {
    var d = tilstand.dagsdata.filter(function (x) { return x.spiller_id === sp.id; }).sort(function (a, b) { return a.dato < b.dato ? -1 : 1; });
    if (!d.length) return '';
    return '<div class="card"><h2>Mine tall</h2><div class="tabell"><table><tr><th>Dag</th><th>Steg</th><th>Int.min</th><th>Km</th><th>Kilde</th></tr>' +
      d.map(function (x) {
        return '<tr><td>' + esc(dagNavn(x.dato)) + '</td><td>' + tall(x.steg) + '</td><td>' + tall(x.intmin) + '</td><td>' + tall(x.km, 2) + '</td><td>' + esc(kildeNavn(x.kilde)) + '</td></tr>';
      }).join('') + '</table></div></div>';
  }

  function loggKort() {
    var t = tilstand, h = [];
    var forsteKapp = {};
    t.avkryssinger.slice().sort(function (a, b) { return Date.parse(a.tid) - Date.parse(b.tid); }).forEach(function (a) {
      var r = R.finnRute(t, a.pos), sp = R.finnSpiller(t, a.spiller_id);
      if (!r || !sp) return;
      var tekst = esc(sp.navn) + (r.type === 'dagsmal' ? ' nådde dagsmålet ' : ' tok ') + esc(ruteTekst(r, sp));
      if (r.kapp && !forsteKapp[r.pos]) { forsteKapp[r.pos] = 1; tekst += t.spill.kapplaas ? ' og låste en kapp-rute ⚡' : ' (kapp-rute) ⚡'; }
      h.push({ t: Date.parse(a.tid), tekst: tekst });
    });
    // Synk: bare siste gang per spiller, ikke én linje per oppdatering.
    var sist = {};
    t.dagsdata.forEach(function (d) {
      if (!d.oppdatert) return;
      var ms = Date.parse(d.oppdatert);
      if (!sist[d.spiller_id] || ms > sist[d.spiller_id].t) sist[d.spiller_id] = { t: ms, kilde: d.kilde };
    });
    var synk = Object.keys(sist).map(function (id) { return { id: id, t: sist[id].t, kilde: sist[id].kilde }; })
      .sort(function (a, b) { return b.t - a.t; });
    h.sort(function (a, b) { return b.t - a.t; });
    if (!h.length && !synk.length) return '';
    var html = '<div class="card"><h2>Logg</h2>';
    if (synk.length) {
      html += '<h3>Sist synket</h3><ul class="logg">' + synk.map(function (x) {
        return '<li><time>' + esc(tid(x.t, true)) + '</time>' + esc(navnPa(x.id)) +
          (KILDER[x.kilde] ? ' (' + esc(kildeNavn(x.kilde)) + ')' : ' (registrert selv)') + '</li>';
      }).join('') + '</ul>';
    }
    if (h.length) {
      html += (synk.length ? '<h3>Hendelser</h3>' : '') + '<ul class="logg">' + h.slice(0, 30).map(function (x) {
        return '<li><time>' + esc(tid(x.t, true)) + '</time>' + x.tekst + '</li>';
      }).join('') + '</ul>';
    }
    return html + '</div>';
  }

  function megKort(sp, st) {
    var h = '<div class="card"><details' + (bekreftUt ? ' open' : '') + '><summary>Meg i dette spillet</summary>';
    h += '<p>Stegmål: <b>' + tall(sp.stegmal) + '</b> per dag · ukemål: <b>' + tall(sp.intmal) + '</b> intensitetsminutter' +
      (st === 'venter' ? '' : ' (låst ved start)') + '</p>';
    if (st === 'venter') {
      h += '<form id="mal">' + malFelt(sp.stegmal, sp.intmal) + '<div class="knapper"><button class="sekundar" type="submit">Lagre mål</button></div></form>';
    }
    if (!lager.demo) {
      h += '<label for="egen">Din personlige lenke</label><p class="hint">Bruk den for å åpne spillet som deg på en annen telefon eller PC. Ikke del den, den virker som et passord.</p>' +
        '<div class="lenke"><input type="text" id="egen" readonly value="' + esc(lenke({ spill: tilstand.spill.id, meg: meg.spiller_id + '.' + meg.token })) + '"><button class="sekundar" data-kopier="egen">Kopier</button></div>';
    }
    h += '<div class="knapper">' + (bekreftUt
      ? '<span>Sikker? Navnet ditt, tallene dine og rutene dine slettes fra spillet.</span><button class="fare" id="ut-ja">Ja, meld meg ut</button><button class="sekundar" id="ut-nei">Avbryt</button>'
      : '<button class="fare" id="ut">Meld meg ut og slett mine data</button>') + '</div>';
    return h + '</details></div>';
  }

  /* ---------- hendelser ---------- */
  function kobleHendelser(sp) {
    app.querySelectorAll('.rute').forEach(function (el) {
      var velg = function () { valgtPos = +el.getAttribute('data-pos'); melding = null; feil = null; tegn(); };
      el.onclick = velg;
      el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); velg(); } };
    });
    var k = document.getElementById('kryss');
    if (k) k.onclick = function () {
      k.disabled = true;
      var r = R.finnRute(tilstand, valgtPos);
      utfor(lager.kryss(meg, valgtPos), 'Krysset av: ' + ruteTekst(r, sp) + '.');
    };
    var a = document.getElementById('auto');
    if (a) a.onclick = function () {
      var pos = R.billigsteIMonster(tilstand, sp.id, naa());
      if (pos === null) return;
      valgtPos = pos; a.disabled = true;
      utfor(lager.kryss(meg, pos), 'Krysset av: ' + ruteTekst(R.finnRute(tilstand, pos), sp) + '.');
    };
    var reg = document.getElementById('reg');
    if (reg) {
      document.getElementById('r-dato').onchange = function () { sisteDato = this.value; tegn(); };
      reg.onsubmit = function (e) {
        e.preventDefault();
        var v = function (id) { var x = document.getElementById(id).value.replace(',', '.').replace(/\s/g, ''); return x === '' ? 0 : +x; };
        var dag = { dato: document.getElementById('r-dato').value, steg: Math.round(v('r-steg')), intmin: Math.round(v('r-int')), km: v('r-km') };
        if ([dag.steg, dag.intmin, dag.km].some(isNaN)) return visFeil(new Error('Skriv inn tall.'));
        sisteDato = dag.dato;
        var for_ = R.mineRuter(tilstand, sp.id);
        utfor(lager.lagreDag(meg, dag), 'Lagret tallene for ' + dagNavn(dag.dato) + '.').then(function () {
          if (!tilstand || !meg) return;
          var nye = Object.keys(R.mineRuter(tilstand, sp.id)).filter(function (p) { return for_[p] === undefined; });
          if (nye.length) { melding += ' Du nådde ' + (nye.length === 1 ? 'et dagsmål' : nye.length + ' dagsmål') + ', og det er krysset av!'; tegn(); }
        });
      };
    }
    app.querySelectorAll('[data-koble]').forEach(function (b) {
      b.onclick = function () {
        app.querySelectorAll('[data-koble]').forEach(function (x) { x.disabled = true; });
        lager.kildeStart(b.getAttribute('data-koble'), meg).then(function (url) { location.href = url; }).catch(function (e) {
          app.querySelectorAll('[data-koble]').forEach(function (x) { x.disabled = false; });
          visFeil(e);
        });
      };
    });
    var kFra = document.getElementById('k-fra');
    if (kFra) kFra.onclick = function () {
      var n = kildeNavn(kFra.getAttribute('data-kilde'));
      kFra.disabled = true;
      utfor(lager.kildeKobleFra(kFra.getAttribute('data-kilde'), meg), n + ' er koblet fra. Tallene du allerede har fått, blir liggende, men du får ikke nye før du kobler til igjen.');
    };
    var kHent = document.getElementById('k-hent');
    if (kHent) kHent.onclick = function () {
      var n = kildeNavn(kHent.getAttribute('data-kilde'));
      kHent.disabled = true; kHent.textContent = 'Henter …';
      utfor(lager.kildeOppdater(kHent.getAttribute('data-kilde'), meg), 'Tallene er hentet fra ' + n + '. Mangler noe, synk klokka i appen og prøv igjen om litt.');
    };
    var mal = document.getElementById('mal');
    if (mal) mal.onsubmit = function (e) {
      e.preventDefault(); var m = lesMal();
      utfor(lager.endreMal(meg, m.stegmal, m.intmal), 'Målene er lagret.');
    };
    var ut = document.getElementById('ut');
    if (ut) ut.onclick = function () { bekreftUt = true; tegn(); };
    var nei = document.getElementById('ut-nei');
    if (nei) nei.onclick = function () { bekreftUt = false; tegn(); };
    var ja = document.getElementById('ut-ja');
    if (ja) ja.onclick = function () {
      lager.forlat(meg, sp && (sp.kilde || (sp.garmin ? 'garmin' : null))).then(function () { glemMeg(spillId); bekreftUt = false; meg = null; melding = null; return last(); }).catch(visFeil);
    };
    app.querySelectorAll('[data-kopier]').forEach(function (b) {
      b.onclick = function (e) {
        e.preventDefault();
        var inp = document.getElementById(b.getAttribute('data-kopier'));
        inp.select();
        (navigator.clipboard ? navigator.clipboard.writeText(inp.value) : Promise.reject()).then(function () { b.textContent = 'Kopiert!'; }, function () { document.execCommand('copy'); b.textContent = 'Kopiert!'; });
      };
    });
    app.querySelectorAll('[data-spol]').forEach(function (b) {
      b.onclick = function () { utfor(lager.spolFram(spillId, +b.getAttribute('data-spol')), 'Klokka er spolt fram ' + b.textContent.replace('Spol fram ', '') + '. Testspillerne har gått og krysset.'); };
    });
  }

  /* ---------- oppstart ---------- */
  if (!spillId) { visStart(); return; }
  if (koblingSvar) {
    var kn = kildeNavn(koblingKilde || 'garmin');
    if (koblingSvar === 'ok') melding = kn + ' er koblet til! Nye tall kommer automatisk når klokka synker' +
      (KILDER[koblingKilde] && KILDER[koblingKilde].historikk ? ', og dagene i spillet så langt er hentet.' : '.');
    else if (koblingSvar === 'avbrutt') feil = kn + ' ble ikke koblet til. Du kan prøve igjen når du vil.';
    else if (koblingSvar === 'utlopt') feil = kn + '-innloggingen tok for lang tid. Prøv igjen.';
    else if (koblingSvar === 'brukt') feil = 'Denne ' + kn + '-kontoen er allerede koblet til en annen spiller i dette spillet. Hver klokke kan bare brukes av én spiller.';
    else if (koblingSvar === 'samtykke') feil = kn + ' ble ikke koblet til fordi du ikke godtok alle samtykkene hos ' + kn + '. Prøv igjen og godta dem.';
    else feil = 'Noe gikk galt med ' + kn + '-tilkoblingen. Prøv igjen litt senere.';
  }
  last();
  if (!lager.demo) {
    setInterval(function () {
      var skriver = document.activeElement && /INPUT|SELECT/.test(document.activeElement.tagName);
      if (!document.hidden && !skriver) { var f = feil; last().then(function () { feil = f; }); }
    }, 20000);
  }
})();
