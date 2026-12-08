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
function render(tab) {
  const c = $("content");
  document.querySelectorAll("nav button").forEach(button => button.classList.toggle("active", button.dataset.tab === tab));

  if (tab === "overview") {
    const totalCoins = data.users.reduce((sum, user) => sum + Number(user.balance || 0), 0);
    c.innerHTML = `
      <div class="grid">
        <div class="card stat"><small>Kullanıcı</small><strong>${data.users.length}</strong></div>
        <div class="card stat"><small>Maç kaydı</small><strong>${data.matches.length}</strong></div>
        <div class="card stat"><small>Toplam kullanıcı jetonu</small><strong>${totalCoins}</strong></div>
        <div class="card stat"><small>Jeton hareketi</small><strong>${data.transactions.length}</strong></div>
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

  if (tab === "matches") {
    c.innerHTML = `
      <div class="card"><h2>Maç ekle / düzenle</h2>
        <input id="mid" type="hidden">
        <label>Maç başlığı<input id="mtitle" placeholder="Takım A - Takım B"></label>
        <label>Maç tarihi (isteğe bağlı)<input id="mdate" type="datetime-local"></label>
        <label>Jeton fiyatı<input id="price" type="number" min="0" value="100"></label>
        <label>Kilitli analiz içeriği<textarea id="mdesc" rows="7" placeholder="Jetonla açılacak analiz metni"></textarea></label>
        <label class="check"><input id="active" type="checkbox" checked> Aktif</label>
        <button id="saveMatchBtn">Maçı kaydet</button><button class="secondary" id="clearMatchBtn">Formu temizle</button><p id="msg"></p>
      </div>
      <div class="card"><h2>Maçlar</h2>${data.matches.map(m => `
        <div class="item">
          <b>${esc(m.title)}</b><br><small>${m.coin_price} jeton · ${m.is_active ? "Aktif" : "Pasif"} · ${esc(m.id)}</small>
          <div class="actions"><button class="secondary" data-edit="${esc(m.id)}">Düzenle</button>
          ${m.is_active ? `<button class="danger" data-deactivate="${esc(m.id)}">Pasife al</button>` : ""}</div>
        </div>`).join("") || "<p>Henüz maç eklenmemiş.</p>"}</div>`;
    $("saveMatchBtn").onclick = saveMatch;
    $("clearMatchBtn").onclick = clearMatch;
    c.querySelectorAll("[data-edit]").forEach(button => button.onclick = () => editMatch(button.dataset.edit));
    c.querySelectorAll("[data-deactivate]").forEach(button => button.onclick = () => deactivateMatch(button.dataset.deactivate));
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
    c.querySelectorAll("[data-code-toggle]").forEach(button => button.onclick = () => toggleCode(button.dataset.codeToggle, button.dataset.active !== "true"));
  }

  if (tab === "settings") {
    c.innerHTML = `<div class="card"><h2>Telegram bağlantısı</h2>
      <p>Bu düğme botun Telegram webhook bağlantısını Render adresine kurar. Bunu bir kez çalıştırman yeterli.</p>
      <button id="webhookBtn">Botu Telegram'a bağla</button><p id="msg"></p>
      <p class="muted">Shopier ödemeleri şimdilik manuel kontrol edilir. Ödeme sonrası kullanıcıyı Kullanıcılar bölümünden bulup Genel Bakış'tan jeton ekleyebilirsin.</p>
      <p>Bot: <b>@iddiarotasiasistan_bot</b><br>Destek: <b>@${esc("suskunkartal")}</b></p>
    </div>`;
    $("webhookBtn").onclick = setupWebhook;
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
    const dateValue = $("mdate").value;
    await api("/admin/matches", {
      id: $("mid").value || undefined,
      title: $("mtitle").value,
      description: $("mdesc").value,
      locked_content: $("mdesc").value,
      coin_price: Number($("price").value),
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
  $("mdesc").value = match.locked_content || match.description || "";
  $("price").value = match.coin_price ?? 0;
  $("mdate").value = match.match_date ? new Date(match.match_date).toISOString().slice(0, 16) : "";
  $("active").checked = Boolean(match.is_active);
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function clearMatch() {
  $("mid").value = "";
  $("mtitle").value = "";
  $("mdesc").value = "";
  $("price").value = "100";
  $("mdate").value = "";
  $("active").checked = true;
}
async function deactivateMatch(id) {
  if (!confirm("Bu maç pasife alınsın mı?")) return;
  try { await api("/admin/matches/delete", { id }); await load("matches"); }
  catch (error) { alert(error.message); }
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
