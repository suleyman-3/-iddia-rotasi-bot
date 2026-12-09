let token = "";
let data = {};
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[ch]));

async function api(path, body) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "İşlem başarısız.");
  return result;
}

$("loginBtn").onclick = async () => {
  $("loginMsg").textContent = "Kontrol ediliyor...";
  try {
    const result = await api("/admin/login", { password: $("password").value });
    token = result.token;
    $("login").hidden = true;
    $("app").hidden = false;
    await load("overview");
  } catch (error) {
    $("loginMsg").textContent = error.message;
  }
};
$("password").addEventListener("keydown", event => {
  if (event.key === "Enter") $("loginBtn").click();
});

async function load(tab = "overview") {
  data = await api("/admin/data");
  render(tab);
}
function notice(message, error = false) {
  const target = $("msg");
  if (target) {
    target.textContent = message;
    target.className = error ? "error" : "success";
  } else alert(message);
}
function resultLabel(status) {
  if (status === "won") return '<span class="status won">Kazandı</span>';
  if (status === "lost") return '<span class="status lost">Kaybetti</span>';
  return '<span class="status pending">Sonuç bekliyor</span>';
}
let dailyReport = { date: "", items: [], user_count: 0, total_coins: 0 };
async function loadDailyReport(date) {
  try {
    dailyReport = await api(`/admin/daily-report?date=${encodeURIComponent(date)}`);
    const summary = $("reportSummary");
    const rows = $("reportRows");
    if (!summary || !rows) return;
    summary.innerHTML = `<div class="card stat"><small>Bekleyen kullanıcı</small><strong>${dailyReport.user_count}</strong></div><div class="card stat"><small>Aktarılacak jeton</small><strong>${dailyReport.total_coins}</strong></div>`;
    rows.innerHTML = dailyReport.items.map(item => `<div class="item"><b>${esc(item.user?.first_name || "İsimsiz")} ${item.user?.username ? "@" + esc(item.user.username) : ""}</b><br><small>Telegram ID: ${esc(item.user?.telegram_id || "")} · ${item.transactions} ödül hareketi</small><div class="actions"><b>${item.amount} jeton</b><button class="danger" data-transferred="${esc(item.user_id)}" data-amount="${item.amount}">Aktarıldı</button></div></div>`).join("") || "<p>Bu tarih için bekleyen aktarım yok.</p>";
    rows.querySelectorAll("[data-transferred]").forEach(button => button.onclick = async () => {
      if (!confirm(`${button.dataset.amount} jeton aktarıldı olarak işaretlensin mi? Kullanıcı rapordan kaldırılacak.`)) return;
      try {
        await api("/admin/daily-report/transferred", { date: dailyReport.date, user_id: button.dataset.transferred, amount: Number(button.dataset.amount) });
        await loadDailyReport(dailyReport.date);
      } catch (error) { $("reportMsg").textContent = error.message; }
    });
  } catch (error) { const target = $("reportMsg"); if (target) target.textContent = error.message; }
}
function exportDailyCsv() {
  const lines = [["Tarih", "Telegram ID", "Kullanıcı", "Jeton", "Hareket sayısı"], ...dailyReport.items.map(x => [dailyReport.date, x.user?.telegram_id || "", x.user?.username || x.user?.first_name || "", x.amount, x.transactions])];
  const csv = "\ufeff" + lines.map(row => row.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = `jeton-raporu-${dailyReport.date}.csv`; a.click(); URL.revokeObjectURL(url);
}

function render(tab) {
  const c = $("content");
  document.querySelectorAll("nav button").forEach(button =>
    button.classList.toggle("active", button.dataset.tab === tab)
  );

  if (tab === "overview") {
    const totalCoins = data.users.reduce((sum, user) => sum + Number(user.balance || 0), 0);
    const activeMatches = data.matches.filter(m => m.is_active && (m.result_status || "pending") === "pending").length;
    const completedMatches = data.matches.filter(m => ["won", "lost"].includes(m.result_status)).length;
    c.innerHTML = `
      <div class="grid">
        <div class="card stat"><small>Kullanıcı</small><strong>${data.users.length}</strong></div>
        <div class="card stat"><small>Aktif maç</small><strong>${activeMatches}</strong></div>
        <div class="card stat"><small>Sonuçlanan maç</small><strong>${completedMatches}</strong></div>
        <div class="card stat"><small>Toplam kullanıcı jetonu</small><strong>${totalCoins}</strong></div>
      </div>
      <div class="card"><h2>Jeton ekle / çıkar</h2>
        <div class="form-grid">
          <label>Telegram kullanıcı ID<input id="uid" placeholder="Örn. 123456789"></label>
          <label>Jeton miktarı<input id="amt" type="number" placeholder="+ ekle / - çıkar"></label>
          <label>Açıklama<input id="note" placeholder="Örn. Shopier siparişi"></label>
        </div>
        <button id="coinBtn">Bakiyeyi güncelle</button><p id="msg"></p>
      </div>
      <div class="card"><h2>Son jeton hareketleri</h2>${data.transactions.slice(0, 30).map(x =>
        `<div class="item">${esc(x.user_id)} · ${x.amount} jeton · ${esc(x.transaction_type)} · ${esc(x.description || "")}</div>`
      ).join("") || "<p>Henüz hareket yok.</p>"}</div>`;
    $("coinBtn").onclick = addCoins;
  }

  if (tab === "report") {
    c.innerHTML = `<div class="card"><h2>Günlük jeton aktarım raporu</h2>
      <p class="muted">Türkiye saatiyle seçilen günün ödül kazançları. Aktarıldı işaretlenen kullanıcı bekleyen listeden çıkar; jeton hareket geçmişi korunur.</p>
      <div class="form-grid"><label>Rapor tarihi<input id="reportDate" type="date"></label>
      <div><button id="reportRefresh">Raporu getir</button> <button class="secondary" id="reportCsv">CSV indir</button></div></div>
      <div id="reportSummary" class="grid"></div><div id="reportRows"></div><p id="reportMsg"></p>
    </div>`;
    const date = new Date();
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(date);
    $("reportDate").value = localDate;
    loadDailyReport(localDate);
    $("reportRefresh").onclick = () => loadDailyReport($("reportDate").value);
    $("reportCsv").onclick = exportDailyCsv;
  }

  if (tab === "matches") {
    const pending = data.matches.filter(m => (m.result_status || "pending") === "pending");
    const completed = data.matches.filter(m => ["won", "lost"].includes(m.result_status));
    c.innerHTML = `
      <div class="card">
        <h2>Maç yayınla / düzenle</h2>
        <p class="muted">Tek ücret bütün içeriği açar. Ücretsiz seçilirse tahmin, yorum ve oran herkes tarafından görülür.</p>
        <input id="mid" type="hidden">
        <label>Maç başlığı<input id="mtitle" placeholder="Örn. Günün Kalesi"></label>
        <label>Maç adı<input id="mname" placeholder="Örn. Galatasaray - Fenerbahçe"></label>
        <label>Maç tarihi (isteğe bağlı)<input id="mdate" type="datetime-local"></label>
        <label>Tahmin<textarea id="prediction" rows="2" placeholder="Örn. 2.5 Gol Üst"></textarea></label>
        <label>Yorum / analiz<textarea id="comment" rows="4" placeholder="Maç değerlendirmesi..."></textarea></label>
        <label>Oran<input id="odds" placeholder="Örn. 1.85"></label>
        <div class="form-grid">
          <label>İçerik erişimi
            <select id="priceMode">
              <option value="free">Ücretsiz – Herkes görsün</option>
              <option value="paid">Jetonla aç – İçerik gizli olsun</option>
            </select>
          </label>
          <label>Tek seferlik açma bedeli (jeton)<input id="price" type="number" min="1" value="17"></label>
        </div>
        <label class="check"><input id="active" type="checkbox" checked> Yayında</label>
        <p class="muted">Ücretli maçta kullanıcı bir kez ödeme yapar; tahmin, yorum ve oran birlikte açılır. Aynı maç için ikinci kez jeton kesilmez.</p>
        <button id="saveMatchBtn">Maçı yayınla / kaydet</button>
        <button class="secondary" id="clearMatchBtn">Formu temizle</button>
        <p id="msg"></p>
      </div>
      <div class="card"><h2>Yayındaki maçlar (${pending.length})</h2>
        ${pending.map(m => `
          <div class="item">
            <b>${esc(m.title)}</b> · ${esc(m.match_name || "")}<br>
            <small>${Number(m.coin_price) === 0 ? "Ücretsiz" : `${m.coin_price} jeton · Tüm analiz`} · ${m.is_active ? "Aktif" : "Pasif"}</small>
            <div class="actions">
              <button class="secondary" data-edit="${esc(m.id)}">Düzenle</button>
              <button class="secondary" data-result="won" data-id="${esc(m.id)}">Kazandı</button>
              <button class="danger" data-result="lost" data-id="${esc(m.id)}">Kaybetti</button>
              ${m.is_active ? `<button class="secondary" data-deactivate="${esc(m.id)}">Pasife al</button>` : ""}
            </div>
          </div>`).join("") || "<p>Yayında maç yok.</p>"}
      </div>
      <div class="card"><h2>Sonuçlanan maçlar (${completed.length})</h2>
        ${completed.map(m => `
          <div class="item">
            <b>${esc(m.title)}</b> · ${esc(m.match_name || "")}<br>
            ${resultLabel(m.result_status)}
            <small> · ${m.result_updated_at ? new Date(m.result_updated_at).toLocaleString("tr-TR") : ""}</small>
            <div class="actions">
              <button class="danger" data-remove-match="${esc(m.id)}">Sil</button>
            </div>
          </div>`).join("") || "<p>Henüz sonuçlanan maç yok.</p>"}
      </div>`;

    $("priceMode").onchange = () => {
      const free = $("priceMode").value === "free";
      $("price").disabled = free;
      if (free) $("price").value = "0";
      else if (Number($("price").value) === 0) $("price").value = "17";
    };
    $("saveMatchBtn").onclick = saveMatch;
    $("clearMatchBtn").onclick = clearMatch;
    c.querySelectorAll("[data-edit]").forEach(button => button.onclick = () => editMatch(button.dataset.edit));
    c.querySelectorAll("[data-deactivate]").forEach(button => button.onclick = () => deactivateMatch(button.dataset.deactivate));
    c.querySelectorAll("[data-result]").forEach(button => button.onclick = () =>
      setMatchResult(button.dataset.id, button.dataset.result)
    );
    c.querySelectorAll("[data-remove-match]").forEach(button => button.onclick = () =>
      removeMatch(button.dataset.removeMatch)
    );
  }

  if (tab === "users") {
    c.innerHTML = `<div class="card"><h2>Kullanıcılar (${data.users.length})</h2>
      <input id="userSearch" placeholder="ID, kullanıcı adı veya isim ara">
      <div id="userRows">${userRows(data.users)}</div></div>`;
    $("userSearch").oninput = () => {
      const q = $("userSearch").value.toLowerCase();
      $("userRows").innerHTML = userRows(data.users.filter(u =>
        [u.telegram_id, u.username, u.first_name].some(v => String(v || "").toLowerCase().includes(q))
      ));
    };
  }

  if (tab === "codes") {
    c.innerHTML = `<div class="card"><h2>Hediye kodu oluştur</h2>
      <label>Kod<input id="code" placeholder="Örn. HOSGELDIN"></label>
      <div class="form-grid"><label>Jeton miktarı<input id="cc" type="number" min="1"></label>
      <label>Kullanım limiti<input id="uses" type="number" min="1" value="1"></label>
      <label>Son kullanma tarihi (isteğe bağlı)<input id="expiry" type="datetime-local"></label></div>
      <button id="makeCodeBtn">Kodu oluştur</button><p id="msg"></p></div>
      <div class="card"><h2>Mevcut kodlar</h2>${data.codes.map(x => `
        <div class="item"><b>${esc(x.code)}</b> · ${x.coin_amount} jeton · kullanım: ${x.uses_count}/${x.max_uses}
          · ${x.is_active ? "Aktif" : "Pasif"}
          <button class="secondary" data-code-toggle="${esc(x.id)}" data-active="${x.is_active ? "true" : "false"}">${x.is_active ? "Pasife al" : "Aktifleştir"}</button>
        </div>`).join("") || "<p>Henüz kod yok.</p>"}</div>`;
    $("makeCodeBtn").onclick = makeCode;
    c.querySelectorAll("[data-code-toggle]").forEach(button =>
      button.onclick = () => toggleCode(button.dataset.codeToggle, button.dataset.active !== "true")
    );
  }

  if (tab === "settings") {
    c.innerHTML = `<div class="card"><h2>Telegram bağlantısı</h2>
      <p>Bu düğme botun Telegram webhook bağlantısını Render adresine kurar. Bunu bir kez çalıştırman yeterli.</p>
      <button id="webhookBtn">Botu Telegram'a bağla</button><p id="msg"></p>
      <p class="muted">Shopier ödemeleri şimdilik manuel kontrol edilir. Ödeme sonrası kullanıcıyı Kullanıcılar bölümünden bulup Genel Bakış'tan jeton ekleyebilirsin.</p>
      <p>Bot: <b>@iddiarotasiasistan_bot</b><br>Destek: <b>@${esc("suskunkartal")}</b></p>
    </div>
    <div class="card"><h2>📢 Anlık Telegram bildirimi</h2>
      <p class="muted">Mesaj, botu daha önce başlatmış ve engellenmemiş kullanıcılara gönderilir.</p>
      <label>Bildirim mesajı<textarea id="broadcastText" rows="5" maxlength="4000" placeholder="Kullanıcılara göndermek istediğin duyuruyu yaz..."></textarea></label>
      <button id="broadcastBtn">Tüm kullanıcılara gönder</button>
      <p id="broadcastMsg"></p>
    </div>`;
    $("webhookBtn").onclick = setupWebhook;
    $("broadcastBtn").onclick = sendBroadcast;
  }

  if (tab === "orders") {
    c.innerHTML = `<div class="card"><h2>Ödeme kayıtları</h2>
      ${data.orders.map(order => `<div class="item">${esc(order.provider_order_id || order.id)} · ${order.amount} ${esc(order.currency)} · ${order.coin_amount} jeton · ${esc(order.status)}</div>`).join("") || "<p>Henüz ödeme kaydı yok. Shopier satışları şimdilik manuel takip ediliyor.</p>"}
    </div>`;
  }
}

function userRows(users) {
  return users.map(u => `<div class="item"><b>${esc(u.first_name || "İsimsiz")} ${u.username ? "@" + esc(u.username) : ""}</b><br>
    <small>Telegram ID: ${esc(u.telegram_id)} · Bakiye: ${u.balance} jeton</small></div>`).join("") || "<p>Kullanıcı bulunamadı.</p>";
}

async function addCoins() {
  try {
    const result = await api("/admin/coins", {
      telegram_id: $("uid").value.trim(),
      amount: Number($("amt").value),
      note: $("note").value
    });
    notice(`Bakiye güncellendi. Yeni bakiye: ${result.balance} jeton`);
    await load("overview");
  } catch (error) { notice(error.message, true); }
}

async function saveMatch() {
  try {
    const free = $("priceMode").value === "free";
    const dateValue = $("mdate").value;
    await api("/admin/matches", {
      id: $("mid").value || undefined,
      title: $("mtitle").value,
      match_name: $("mname").value,
      prediction: $("prediction").value,
      analysis_comment: $("comment").value,
      odds: $("odds").value,
      coin_price: free ? 0 : Number($("price").value),
      match_date: dateValue ? new Date(dateValue).toISOString() : null,
      is_active: $("active").checked
    });
    await load("matches");
    notice("Maç kaydedildi.");
  } catch (error) { notice(error.message, true); }
}

function editMatch(id) {
  const match = data.matches.find(item => String(item.id) === String(id));
  if (!match) return;
  $("mid").value = match.id;
  $("mtitle").value = match.title || "";
  $("mname").value = match.match_name || "";
  $("prediction").value = match.prediction || match.locked_content || "";
  $("comment").value = match.analysis_comment || "";
  $("odds").value = match.odds || "";
  $("priceMode").value = Number(match.coin_price) === 0 ? "free" : "paid";
  $("price").value = match.coin_price ?? 17;
  $("price").disabled = Number(match.coin_price) === 0;
  $("mdate").value = match.match_date ? new Date(match.match_date).toISOString().slice(0, 16) : "";
  $("active").checked = Boolean(match.is_active);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function clearMatch() {
  $("mid").value = "";
  $("mtitle").value = "";
  $("mname").value = "";
  $("prediction").value = "";
  $("comment").value = "";
  $("odds").value = "";
  $("priceMode").value = "free";
  $("price").value = "0";
  $("price").disabled = true;
  $("mdate").value = "";
  $("active").checked = true;
}

async function setMatchResult(id, resultStatus) {
  const label = resultStatus === "won" ? "KAZANDI" : "KAYBETTİ";
  if (!confirm(`Bu maçın sonucunu ${label} olarak kaydedip arşive taşıyalım mı?`)) return;
  try {
    await api("/admin/matches/result", { id, result_status: resultStatus });
    await load("matches");
    notice("Maç sonucu kaydedildi ve sonuçlanan maçlara taşındı.");
  } catch (error) { alert(error.message); }
}

async function deactivateMatch(id) {
  if (!confirm("Bu maç pasife alınsın mı?")) return;
  try { await api("/admin/matches/delete", { id }); await load("matches"); }
  catch (error) { alert(error.message); }
}

async function removeMatch(id) {
  if (!confirm("Bu sonuçlanmış maç kalıcı olarak silinsin mi? Bu işlem geri alınamaz.")) return;
  try {
    await api("/admin/matches/remove", { id });
    await load("matches");
    notice("Maç arşivden silindi.");
  } catch (error) { alert(error.message); }
}

async function sendBroadcast() {
  const message = $("broadcastText").value.trim();
  if (!message) {
    $("broadcastMsg").textContent = "Önce bildirim mesajını yaz.";
    return;
  }
  if (!confirm("Bu bildirim botu başlatmış tüm engellenmemiş kullanıcılara gönderilsin mi?")) return;
  const button = $("broadcastBtn");
  button.disabled = true;
  button.textContent = "Gönderiliyor...";
  $("broadcastMsg").textContent = "Gönderim başladı. Lütfen paneli kapatma.";
  try {
    const result = await api("/admin/broadcast", { message });
    $("broadcastMsg").textContent = `Gönderim tamamlandı. Başarılı: ${result.sent} · Başarısız: ${result.failed} · Toplam: ${result.total}`;
    $("broadcastText").value = "";
  } catch (error) {
    $("broadcastMsg").textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Tüm kullanıcılara gönder";
  }
}

async function makeCode() {
  try {
    const expiry = $("expiry").value;
    await api("/admin/codes", {
      code: $("code").value,
      coins: Number($("cc").value),
      max_uses: Number($("uses").value),
      expires_at: expiry ? new Date(expiry).toISOString() : null
    });
    await load("codes");
    notice("Hediye kodu oluşturuldu.");
  } catch (error) { notice(error.message, true); }
}

async function toggleCode(id, active) {
  try { await api("/admin/codes/toggle", { id, is_active: active }); await load("codes"); }
  catch (error) { alert(error.message); }
}

async function setupWebhook() {
  try {
    const result = await api("/setup-webhook", {});
    notice(result.message || "Telegram bağlantısı kuruldu.");
  } catch (error) { notice(error.message, true); }
}

document.querySelectorAll("nav button").forEach(button => {
  button.onclick = () => {
    const tab = button.dataset.tab;
    load(tab).catch(error => alert(error.message));
  };
});
                 
