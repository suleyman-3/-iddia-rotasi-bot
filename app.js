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
    c.innerHTML = `
      <div class="grid">
        <div class="card stat"><small>Kullanıcı</small><strong>${data.users.length}</strong></div>
        <div class="card stat"><small>Toplam kullanıcı jetonu</small><strong>${totalCoins}</strong></div>
        <div class="card stat"><small>Aktif çekiliş</small><strong>${(data.giveaways || []).filter(x => x.status === "active").length}</strong></div>
        <div class="card stat"><small>Aktif sosyal görev</small><strong>${(data.tasks || []).filter(x => x.is_active).length}</strong></div>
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

  if (tab === "giveaways") {
    c.innerHTML = `<div class="card"><h2>Çekiliş oluştur / düzenle</h2><input id="gid" type="hidden"><label>Başlık<input id="gtitle" placeholder="Haftanın çekilişi"></label><label>Ödül<input id="gprize" placeholder="Örn. 500 jeton"></label><label>Açıklama<textarea id="gdesc"></textarea></label><label>Bitiş tarihi<input id="gend" type="datetime-local"></label><label class="check"><input id="gchannel" type="checkbox" checked> Telegram kanal üyeliği zorunlu</label><button id="gsave">Kaydet</button><button class="secondary" id="gclear">Temizle</button><p id="msg"></p></div><div class="card"><h2>Çekilişler</h2>${(data.giveaways||[]).map(g=>`<div class="item"><b>${esc(g.title)}</b> · ${esc(g.prize)}<br><small>${esc(g.status)} · ${new Date(g.ends_at).toLocaleString("tr-TR")}</small><div class="actions"><button class="secondary" data-gedit="${g.id}">Düzenle</button><p>Katılımcı: ${(data.giveawayEntries||[]).filter(e=>e.giveaway_id===g.id).length}</p><details><summary>Katılımcı listesini göster (yalnızca yönetici)</summary>${(data.giveawayEntries||[]).filter(e=>e.giveaway_id===g.id).map(e=>`<div>${esc(e.bot_users?.first_name||e.bot_users?.username||e.user_id)} · ${esc(e.bot_users?.telegram_id||'')}</div>`).join('')||'Katılımcı yok.'}</details>${g.status==='active'?`<button class="secondary" data-gdraw="${g.id}">Kazananı belirle</button><button class="secondary" data-gcancel="${g.id}">Pasife al</button>`:''}<button class="danger" data-gdel="${g.id}">Sil</button></div></div>`).join('')||'<p>Henüz çekiliş yok.</p>'}</div>`;
    $('gsave').onclick=async()=>{try{await api('/admin/giveaways',{id:$('gid').value||undefined,title:$('gtitle').value,prize:$('gprize').value,description:$('gdesc').value,ends_at:new Date($('gend').value).toISOString(),channel_required:$('gchannel').checked});await load('giveaways');notice('Çekiliş kaydedildi.')}catch(e){notice(e.message,true)}};
    $('gclear').onclick=()=>{['gid','gtitle','gprize','gdesc','gend'].forEach(id=>$(id).value='');$('gchannel').checked=true};
    c.querySelectorAll('[data-gedit]').forEach(b=>b.onclick=()=>{const g=data.giveaways.find(x=>x.id===b.dataset.gedit);$('gid').value=g.id;$('gtitle').value=g.title;$('gprize').value=g.prize;$('gdesc').value=g.description||'';$('gend').value=new Date(g.ends_at).toISOString().slice(0,16);$('gchannel').checked=g.channel_required;window.scrollTo(0,0)});
    c.querySelectorAll('[data-gdraw]').forEach(b=>b.onclick=async()=>{if(!confirm('Rastgele kazanan belirlensin ve duyurulsun mu?'))return;try{const r=await api('/admin/giveaways/draw',{id:b.dataset.gdraw});alert(`Kazanan belirlendi. Katılımcı: ${r.participant_count}`);await load('giveaways')}catch(e){alert(e.message)}});
    c.querySelectorAll('[data-gcancel]').forEach(b=>b.onclick=async()=>{if(confirm('Çekiliş pasife alınsın mı?')){await api('/admin/giveaways/status',{id:b.dataset.gcancel,status:'cancelled'});await load('giveaways')}});
    c.querySelectorAll('[data-gdel]').forEach(b=>b.onclick=async()=>{if(confirm('Çekiliş ve katılımcıları kalıcı silinsin mi?')){await api('/admin/giveaways/delete',{id:b.dataset.gdel});await load('giveaways')}});
  }

  if (tab === "referrals") {
    const qualified=(data.referrals||[]).filter(x=>x.is_qualified);
    const counts={};qualified.forEach(x=>counts[x.referrer_user_id]=(counts[x.referrer_user_id]||0)+1);
    const refReward=Number((data.featureSettings||[]).find(x=>x.setting_key==='referral_reward_coins')?.setting_value||100);
    c.innerHTML=`<div class="card"><h2>Davet sistemi</h2><p>Yalnızca Telegram kanalına gerçekten yeni katılan ve davet bağlantısını kullanan kullanıcı sayılır. 10 geçerli davette bir kez ödül verilir.</p><label>10 davet ödülü (jeton)<input id="refReward" type="number" min="1" max="100000" value="${refReward}"></label><button id="saveRefReward">Ödülü kaydet</button><p>Doğrulanmış toplam davet: <b>${qualified.length}</b></p></div><div class="card"><h2>Davet kayıtları (özel yönetici görünümü)</h2>${Object.entries(counts).map(([id,n])=>{const u=data.users.find(x=>x.id===id);return `<div class="item">${esc(u?.first_name||u?.username||id)} · Telegram ${esc(u?.telegram_id||'')} · <b>${n}/10</b></div>`}).join('')||'<p>Henüz doğrulanmış davet yok.</p>'}</div>`;
    $('saveRefReward').onclick=async()=>{try{const daily=Number((data.featureSettings||[]).find(x=>x.setting_key==='daily_reward_coins')?.setting_value||10);await api('/admin/feature-settings',{daily_reward_coins:daily,referral_reward_coins:Number($('refReward').value)});await load('referrals');notice('Davet ödülü kaydedildi')}catch(e){notice(e.message,true)}};
  }

  if (tab === "daily") {
    const dailyReward=Number((data.featureSettings||[]).find(x=>x.setting_key==='daily_reward_coins')?.setting_value||10);
    const refReward=Number((data.featureSettings||[]).find(x=>x.setting_key==='referral_reward_coins')?.setting_value||100);
    c.innerHTML=`<div class="card"><h2>Günlük giriş ödülü</h2><p>Her kullanıcı Türkiye tarihine göre günde bir kez alabilir.</p><label>Günlük ödül miktarı (jeton)<input id="dailyReward" type="number" min="1" max="100000" value="${dailyReward}"></label><button id="saveDailyReward">Ödülü kaydet</button><p>Günlük ödül hareketleri Günlük Rapor sekmesinde görünür.</p></div>`;
    $('saveDailyReward').onclick=async()=>{try{await api('/admin/feature-settings',{daily_reward_coins:Number($('dailyReward').value),referral_reward_coins:refReward});await load('daily');notice('Günlük ödül kaydedildi')}catch(e){notice(e.message,true)}};
  }

  if (tab === "tasks") {
    c.innerHTML=`<div class="card"><h2>Sosyal görev oluştur / düzenle</h2><input id="tid" type="hidden"><label>Görev başlığı<input id="ttitle"></label><label>Talimatlar<textarea id="tinst"></textarea></label><label>Ödül jetonu<input id="treward" type="number" min="1" value="20"></label><label>Son tarih (isteğe bağlı)<input id="tend" type="datetime-local"></label><button id="tsave">Görevi kaydet</button><p id="msg"></p></div><div class="card"><h2>Görevler</h2>${(data.tasks||[]).map(t=>`<div class="item"><b>${esc(t.title)}</b> · ${t.reward} jeton · ${t.is_active?'Aktif':'Pasif'}<div class="actions"><button class="secondary" data-tedit="${t.id}">Düzenle</button><button class="secondary" data-ttoggle="${t.id}" data-active="${t.is_active}">${t.is_active?'Pasife al':'Aktifleştir'}</button><button class="danger" data-tdel="${t.id}">Sil</button></div></div>`).join('')||'<p>Görev yok.</p>'}</div><div class="card"><h2>Kanıt onayları</h2>${(data.submissions||[]).map(x=>`<div class="item"><b>${esc(x.bot_users?.first_name||x.bot_users?.username||x.user_id)}</b> · ${esc(x.bot_social_tasks?.title||'Görev')} · ${esc(x.status)}<p>${esc(x.proof)}</p>${x.status==='pending'?`<div class="actions"><button data-review="${x.id}" data-status="approved">Onayla ve ödüllendir</button><button class="danger" data-review="${x.id}" data-status="rejected">Reddet</button></div>`:''}</div>`).join('')||'<p>Bekleyen kanıt yok.</p>'}</div>`;
    $('tsave').onclick=async()=>{try{await api('/admin/tasks',{id:$('tid').value||undefined,title:$('ttitle').value,instructions:$('tinst').value,reward:Number($('treward').value),ends_at:$('tend').value?new Date($('tend').value).toISOString():null});await load('tasks');notice('Görev kaydedildi')}catch(e){notice(e.message,true)}};
    c.querySelectorAll('[data-tedit]').forEach(b=>b.onclick=()=>{const t=data.tasks.find(x=>x.id===b.dataset.tedit);$('tid').value=t.id;$('ttitle').value=t.title;$('tinst').value=t.instructions;$('treward').value=t.reward;$('tend').value=t.ends_at?new Date(t.ends_at).toISOString().slice(0,16):'';window.scrollTo(0,0)});
    c.querySelectorAll('[data-ttoggle]').forEach(b=>b.onclick=async()=>{await api('/admin/tasks/status',{id:b.dataset.ttoggle,is_active:b.dataset.active!=='true'});await load('tasks')});
    c.querySelectorAll('[data-tdel]').forEach(b=>b.onclick=async()=>{if(confirm('Görev ve başvuruları silinsin mi?')){await api('/admin/tasks/delete',{id:b.dataset.tdel});await load('tasks')}});
    c.querySelectorAll('[data-review]').forEach(b=>b.onclick=async()=>{try{await api('/admin/tasks/review',{id:b.dataset.review,status:b.dataset.status});await load('tasks')}catch(e){alert(e.message)}});
  }

  if (tab === "contests") {
    c.innerHTML=`<div class="card"><h2>Tahmin yarışması oluştur / düzenle</h2><input id="cid" type="hidden"><label>Başlık<input id="ctitle"></label><label>Maç adı<input id="cmatch"></label><label>Açıklama<textarea id="cinst"></textarea></label><label>Kapanış tarihi<input id="cend" type="datetime-local"></label><label>Doğru tahmin ödülü<input id="creward" type="number" min="0" value="25"></label><button id="csave">Yarışmayı kaydet</button><p id="msg"></p></div><div class="card"><h2>Yarışmalar</h2>${(data.contests||[]).map(x=>`<div class="item"><b>${esc(x.title)}</b> · ${esc(x.match_name)} · ${esc(x.status)}<p>${(data.entries||[]).filter(e=>e.contest_id===x.id).length} katılımcı</p><button class="secondary" data-cedit="${x.id}">Düzenle</button>${x.status!=='completed'?`<label>Doğru tahmin<input id="result-${x.id}" placeholder="Örn. 2-1"></label><div class="actions"><button data-cfinish="${x.id}">Sonuçlandır ve ödüllendir</button><button class="secondary" data-cclose="${x.id}">Kapat</button></div>`:''}<button class="danger" data-cdel="${x.id}">Sil</button></div>`).join('')||'<p>Yarışma yok.</p>'}</div><div class="card"><h2>Gönderilen tahminler (yalnızca yönetici)</h2>${(data.entries||[]).map(e=>`<div class="item">${esc(e.bot_users?.first_name||e.bot_users?.username||e.user_id)} · ${esc(e.prediction)}</div>`).join('')||'<p>Tahmin yok.</p>'}</div>`;
    $('csave').onclick=async()=>{try{await api('/admin/contests',{id:$('cid').value||undefined,title:$('ctitle').value,match_name:$('cmatch').value,instructions:$('cinst').value,closes_at:new Date($('cend').value).toISOString(),reward:Number($('creward').value)});await load('contests');notice('Yarışma kaydedildi')}catch(e){notice(e.message,true)}};
    c.querySelectorAll('[data-cedit]').forEach(b=>b.onclick=()=>{const x=data.contests.find(v=>v.id===b.dataset.cedit);$('cid').value=x.id;$('ctitle').value=x.title;$('cmatch').value=x.match_name;$('cinst').value=x.instructions||'';$('cend').value=new Date(x.closes_at).toISOString().slice(0,16);$('creward').value=x.reward;window.scrollTo(0,0)});
    c.querySelectorAll('[data-cfinish]').forEach(b=>b.onclick=async()=>{const result=$('result-'+b.dataset.cfinish).value;if(!confirm(`Doğru tahmin "${result}" olarak kaydedilsin ve eşleşenlere jeton verilsin mi?`))return;try{const r=await api('/admin/contests/finish',{id:b.dataset.cfinish,result_text:result});alert(`Sonuçlandı. Kazanan: ${r.winners}`);await load('contests')}catch(e){alert(e.message)}});
    c.querySelectorAll('[data-cclose]').forEach(b=>b.onclick=async()=>{await api('/admin/contests/status',{id:b.dataset.cclose,status:'closed'});await load('contests')});
    c.querySelectorAll('[data-cdel]').forEach(b=>b.onclick=async()=>{if(confirm('Yarışma ve tahminler silinsin mi?')){await api('/admin/contests/delete',{id:b.dataset.cdel});await load('contests')}});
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
      ${[...(data.orders || []).map(order => ({ label: "Shopier", id: order.provider_order_id || order.id, amount: order.amount, currency: order.currency, coins: order.coin_amount, status: order.status, created_at: order.created_at })), ...(data.starsPayments || []).map(order => ({ label: "Telegram Stars", id: order.telegram_payment_charge_id, amount: order.stars_amount, currency: "Stars", coins: order.coin_amount, status: order.status, created_at: order.created_at }))].map(order => `<div class="item"><b>${esc(order.label)}</b> · ${esc(order.id)} · ${order.amount} ${esc(order.currency)} · ${order.coins} jeton · ${esc(order.status)}<br><small>${order.created_at ? new Date(order.created_at).toLocaleString("tr-TR") : ""}</small></div>`).join("") || "<p>Henüz ödeme kaydı yok. Shopier satışları şimdilik manuel takip ediliyor.</p>"}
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
