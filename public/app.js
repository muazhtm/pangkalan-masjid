(function () {
  // Pengesahan sebelum padam (ganti onsubmit inline, kerana CSP)
  document.addEventListener('submit', function (e) {
    var f = e.target;
    var msg = f.getAttribute && f.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });
  document.querySelectorAll('[data-back]').forEach(function (a) {
    a.addEventListener('click', function (e) { e.preventDefault(); history.back(); });
  });

  // Borang masjid: daerah ikut negeri dipilih
  var neg = document.getElementById('negeri'), dae = document.getElementById('daerah');
  if (neg && dae) {
    var syncDaerah = function () {
      var ada = false;
      dae.querySelectorAll('optgroup').forEach(function (g) {
        var ok = !neg.value || g.label === neg.value;
        g.hidden = !ok; g.disabled = !ok; if (ok) ada = true;
      });
      var sel = dae.selectedOptions[0];
      if (sel && sel.parentNode.tagName === 'OPTGROUP' && sel.parentNode.disabled) dae.value = '';
      dae.disabled = !!neg.value && !ada;
    };
    neg.addEventListener('change', syncDaerah); syncDaerah();
    dae.addEventListener('change', function () {
      var g = dae.selectedOptions[0] && dae.selectedOptions[0].parentNode;
      if (g && g.tagName === 'OPTGROUP' && !neg.value) neg.value = g.label;
    });
  }

  // Tapis Senarai terus bila pilihan berubah
  document.querySelectorAll('form[data-autosubmit]').forEach(function (f) {
    f.addEventListener('change', function (e) { if (e.target.type !== 'search') f.submit(); });
  });

  // Nama fail dipilih
  document.querySelectorAll('.file-btn input[type=file]').forEach(function (inp) {
    inp.addEventListener('change', function () {
      var out = document.getElementById('fail-nama') || document.getElementById('foto-prev');
      if (!out) return;
      var names = Array.prototype.map.call(inp.files, function (f) { return f.name + ' (' + (f.size / 1048576).toFixed(1) + ' MB)'; });
      out.textContent = names.length ? 'Dipilih: ' + names.join(', ') : '';
    });
  });

  // Ukuran lawatan (kaki): jumlah kaki persegi automatik
  var rows = document.getElementById('ukuran-rows');
  if (rows) {
    var out = document.getElementById('jumlah-luas');
    var total = function () {
      var sum = 0;
      rows.querySelectorAll('.urow').forEach(function (r) {
        var p = parseFloat(r.querySelector('[name=u_panjang]').value);
        var l = parseFloat(r.querySelector('[name=u_lebar]').value);
        if (p > 0 && l > 0) sum += p * l;
      });
      out.textContent = (Math.round(sum * 100) / 100).toLocaleString('en-US');
    };
    document.getElementById('add-ukuran').addEventListener('click', function () {
      var clone = rows.querySelector('.urow').cloneNode(true);
      clone.querySelectorAll('input').forEach(function (i) { i.value = ''; });
      rows.appendChild(clone);
      clone.querySelector('input').focus();
    });
    rows.addEventListener('input', total);
  }

  // Dokumen: cadangan status ikut jenis, pilihan "cucian terakhir" hanya untuk invois/laporan
  var dok = document.querySelector('form[data-dok]');
  if (dok) {
    var sel = document.getElementById('dok-status');
    var kc = document.getElementById('kemas-cuci');
    var sync = function (fromUser) {
      var r = dok.querySelector('input[name=jenis]:checked');
      if (!r) return;
      if (fromUser) sel.value = r.getAttribute('data-cadang') || '';
      kc.style.display = r.value === 'Quotation' ? 'none' : '';
    };
    dok.addEventListener('change', function (e) { if (e.target.name === 'jenis') sync(true); });
    sync(false);
  }

  // Borang barang: papar medan ikut jenis (Karpet / Vacuum)
  var bf = document.querySelector('form[data-barang]');
  if (bf) {
    var syncB = function () {
      var j = (bf.querySelector('input[name=jenis]:checked') || {}).value;
      bf.querySelectorAll('[data-k]').forEach(function (el) { el.style.display = j === 'Karpet' ? '' : 'none'; });
      bf.querySelectorAll('[data-v]').forEach(function (el) { el.style.display = j === 'Vacuum' ? '' : 'none'; });
    };
    bf.addEventListener('change', syncB);
    syncB();
  }

  // Pratonton mesej WhatsApp di Tetapan
  var pengirim = document.querySelector('input[name=penghantar]');
  document.querySelectorAll('textarea[data-preview]').forEach(function (ta) {
    var box = ta.parentNode.nextElementSibling;
    var draw = function () {
      box.textContent = 'Pratonton: ' + ta.value
        .split('[PIC]').join('Ustaz Ahmad')
        .split('[penghantar]').join(pengirim.value || '')
        .split('[masjid]').join('Surau Al-Hidayah');
    };
    ta.addEventListener('input', draw);
    pengirim.addEventListener('input', draw);
    draw();
  });
})();

// ---------- Passkey: cap jari / Face ID ----------
(function () {
  var ada = !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create);
  document.querySelectorAll('[data-pk]').forEach(function (el) { el.hidden = !ada; });
  document.querySelectorAll('[data-pk-tiada]').forEach(function (el) { el.hidden = ada; });
  if (!ada) return;

  function keBuf(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }
  function keB64(buf) {
    var u = new Uint8Array(buf), bin = '';
    for (var i = 0; i < u.length; i++) bin += String.fromCharCode(u[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function hantar(url, data) {
    return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.ralat || 'Ralat pelayan.'); return j; }); });
  }
  function ralatMesra(e) {
    if (e && e.name === 'NotAllowedError') return 'Dibatalkan atau tamat masa. Cuba lagi.';
    if (e && e.name === 'InvalidStateError') return 'Peranti ini sudah didaftar.';
    return (e && e.message) || 'Tidak berjaya.';
  }

  // Daftar (Tetapan)
  var btnD = document.getElementById('pk-daftar');
  if (btnD) btnD.addEventListener('click', function () {
    var msg = document.getElementById('pk-mesej');
    msg.textContent = ''; btnD.disabled = true;
    hantar('/passkey/daftar/mula', { kata_laluan: document.getElementById('pk-kata').value })
      .then(function (o) {
        o.challenge = keBuf(o.challenge);
        o.user.id = keBuf(o.user.id);
        (o.excludeCredentials || []).forEach(function (c) { c.id = keBuf(c.id); });
        return navigator.credentials.create({ publicKey: o });
      })
      .then(function (c) {
        return hantar('/passkey/daftar/selesai', {
          id: c.id, rawId: keB64(c.rawId), type: c.type,
          clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
          authenticatorAttachment: c.authenticatorAttachment || undefined,
          response: {
            clientDataJSON: keB64(c.response.clientDataJSON),
            attestationObject: keB64(c.response.attestationObject),
            transports: c.response.getTransports ? c.response.getTransports() : [],
          },
        });
      })
      .then(function () { location.href = '/tetapan#passkey'; location.reload(); })
      .catch(function (e) { msg.textContent = ralatMesra(e); msg.className = 'small err'; btnD.disabled = false; });
  });

  // Log masuk
  var btnM = document.getElementById('pk-masuk');
  if (btnM) btnM.addEventListener('click', function () {
    var err = document.getElementById('pk-ralat');
    err.textContent = ''; btnM.disabled = true;
    hantar('/passkey/masuk/mula')
      .then(function (o) {
        o.challenge = keBuf(o.challenge);
        (o.allowCredentials || []).forEach(function (c) { c.id = keBuf(c.id); });
        return navigator.credentials.get({ publicKey: o });
      })
      .then(function (c) {
        return hantar('/passkey/masuk/selesai', {
          id: c.id, rawId: keB64(c.rawId), type: c.type,
          clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
          authenticatorAttachment: c.authenticatorAttachment || undefined,
          response: {
            clientDataJSON: keB64(c.response.clientDataJSON),
            authenticatorData: keB64(c.response.authenticatorData),
            signature: keB64(c.response.signature),
            userHandle: c.response.userHandle ? keB64(c.response.userHandle) : undefined,
          },
        });
      })
      .then(function () { location.href = '/'; })
      .catch(function (e) { err.textContent = ralatMesra(e); btnM.disabled = false; });
  });
})();
