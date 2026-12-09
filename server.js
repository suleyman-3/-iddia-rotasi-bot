import express from "express";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const required = ["BOT_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "ADMIN_PASSWORD", "APP_URL"];
for (const key of required) {
  if (!process.env[key]) console.warn(`MISSING ENV: ${key}`);
}
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY Render Environment bölümünde tanımlanmalı.");
}

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.json({ limit: "1mb" }));
app.use(express.static(__dirname));

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const token = process.env.BOT_TOKEN || "";
const telegramApi = `https://api.telegram.org/bot${token}`;
const adminUser = (process.env.ADMIN_TELEGRAM || "suskunkartal").replace(/^@/, "");
const appUrl = (process.env.APP_URL || "").replace(/\/$/, "");

const packages = [
  { key: "kesif", name: "Keşif Paketi", coins: 200, url: process.env.SHOPIER_KESIF },
  { key: "pro", name: "Pro Paket", coins: 500, url: process.env.SHOPIER_PRO },
  { key: "efsane", name: "Efsane Paket", coins: 1500, url: process.env.SHOPIER_EFSANE }
];

const menu = {
  keyboard: [
    [{ text: "🎡 Şans Çarkı" }, { text: "🪙 Jeton Cüzdanım" }],
    [{ text: "🔒 Kilitli Maçlar" }, { text: "🎟️ Kod Gir" }],
    [{ text: "🛒 Jeton Satın Al" }, { text: "🔔 Bildirimler" }],
    [{ text: "💬 Destek" }]
  ],
  resize_keyboard: true
};

async function tg(method, body) {
  if (!token) throw new Error("BOT_TOKEN eksik.");
  const response = await fetch(`${telegramApi}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!result.ok) throw new Error(result.description || `Telegram ${method} hatası`);
  return result;
}

async function say(chat_id, text, extra = {}) {
  return tg("sendMessage", { chat_id, text, parse_mode: "HTML", ...extra });
}

async function getUser(from) {
  const row = {
    telegram_id: String(from.id),
    username: from.username || null,
    first_name: from.first_name || null
  };
  const { data, error } = await db.from("bot_users")
    .upsert(row, { onConflict: "telegram_id" })
    .select("id,telegram_id,username,first_name,balance,is_blocked")
    .single();
  if (error) throw error;
  return data;
}

async function findUserByTelegramId(id) {
  const { data, error } = await db.from("bot_users")
    .select("id,telegram_id,username,first_name,balance,is_blocked")
    .eq("telegram_id", String(id)).single();
  if (error) throw error;
  return data;
}

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

function matchContent(match) {
  const parts = [];
  if (match.prediction) parts.push(`🎯 <b>Tahmin:</b> ${safe(match.prediction)}`);
  if (match.analysis_comment) parts.push(`📝 <b>Yorum:</b> ${safe(match.analysis_comment)}`);
  if (match.odds) parts.push(`📈 <b>Oran:</b> ${safe(match.odds)}`);
  if (!parts.length && match.locked_content) parts.push(safe(match.locked_content));
  return parts.join("\n\n") || "Bu maç için henüz içerik girilmemiş.";
}

async function handleMessage(msg) {
  if (!msg?.chat || msg.chat.type !== "private" || !msg.from) return;
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();

  try {
    const user = await getUser(msg.from);
    if (user.is_blocked) {
      await say(chatId, "Hesabın şu anda kullanıma kapalı. Destek için @" + adminUser + " hesabına yaz.");
      return;
    }

    if (text === "/start") {
      await say(chatId, "👋 <b>İddia Rotası'na hoş geldin!</b>\n\nJeton biriktir, kilitli maç analizlerini aç ve haftalık şans çarkını çevir.", { reply_markup: menu });
      return;
    }

    if (text === "🎡 Şans Çarkı" || text === "/cark") {
      const { data, error } = await db.rpc("spin_weekly_wheel", { p_user_id: user.id });
      if (error) throw error;
      if (data?.success) {
        await say(chatId, `🎉 Tebrikler! <b>${data.reward} jeton</b> kazandın!\n🪙 Yeni bakiyen: <b>${data.balance}</b>`, { reply_markup: menu });
      } else {
        await say(chatId, `⏳ ${safe(data?.message || "Bu haftaki çark hakkın henüz yenilenmedi.")}`, { reply_markup: menu });
      }
      return;
    }

    if (text === "🪙 Jeton Cüzdanım" || text === "/cuzdan") {
      const current = await findUserByTelegramId(msg.from.id);
      await say(chatId, `🪙 Cüzdan bakiyen: <b>${current.balance} jeton</b>`, { reply_markup: menu });
      return;
    }

    if (text === "🔒 Kilitli Maçlar" || text === "/maclar") {
      const { data, error } = await db.from("matches")
        .select("id,title,match_name,match_date,coin_price,is_active,prediction,analysis_comment,odds,locked_content,result_status")
        .eq("is_active", true).eq("result_status", "pending")
        .order("match_date", { ascending: true });
      if (error) throw error;
      if (!data?.length) {
        await say(chatId, "Şu anda satışta maç analizi bulunmuyor.", { reply_markup: menu });
        return;
      }

      for (const match of data) {
        const dateText = match.match_date
          ? `\n🗓 ${new Date(match.match_date).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}`
          : "";
        const heading = `⚽ <b>${safe(match.title)}</b>\n🏟 ${safe(match.match_name || "Maç adı belirtilmedi")}${dateText}`;

        if (Number(match.coin_price) === 0) {
          await say(chatId, `${heading}\n\n${matchContent(match)}\n\n🟢 <b>Ücretsiz analiz</b>`, { reply_markup: menu });
        } else {
          await say(chatId, `${heading}\n\n🔒 <b>Analiz kilitli</b>\n🪙 Tüm analizi açma bedeli: <b>${match.coin_price} jeton</b>`, {
            reply_markup: { inline_keyboard: [[{ text: `🔓 Tüm analizi aç · ${match.coin_price} jeton`, callback_data: `unlock:${match.id}` }]] }
          });
        }
      }
      return;
    }

    if (text === "🎟️ Kod Gir") {
      await say(chatId, "Hediye kodunu şu formatta gönder:\n<code>/kod KODUNUZ</code>", { reply_markup: menu });
      return;
    }

    if (text.startsWith("/kod ")) {
      const { data, error } = await db.rpc("redeem_gift_code", {
        p_user_id: user.id,
        p_code: text.slice(5).trim()
      });
      if (error) throw error;
      if (data?.success) {
        await say(chatId, `✅ Kod kullanıldı! <b>${data.reward} jeton</b> eklendi.\nYeni bakiyen: <b>${data.balance} jeton</b>`, { reply_markup: menu });
      } else {
        await say(chatId, `❌ ${safe(data?.message || "Kod kullanılamadı.")}`, { reply_markup: menu });
      }
      return;
    }

    if (text === "🛒 Jeton Satın Al") {
      const rows = packages.filter(p => p.url).map(p => [{ text: `${p.name} · ${p.coins} jeton`, url: p.url }]);
      if (!rows.length) {
        await say(chatId, "Satın alma bağlantıları henüz tanımlanmamış. Destek: @" + adminUser, { reply_markup: menu });
      } else {
        await say(chatId, "Satın almak istediğin paketi seç. Ödeme sonrası jetonun yönetici tarafından hesabına eklenecek.", {
          reply_markup: { inline_keyboard: rows }
        });
      }
      return;
    }

    if (text === "🔔 Bildirimler") {
      await say(chatId, "Yeni maç ve duyurular için kanalımızı takip edebilirsin: @iddiarotasitv", { reply_markup: menu });
      return;
    }

    if (text === "💬 Destek") {
      await say(chatId, `Destek için yöneticimize yazabilirsin: @${adminUser}`, {
        reply_markup: { inline_keyboard: [[{ text: "💬 Yöneticiye yaz", url: `https://t.me/${adminUser}` }]] }
      });
      return;
    }

    await say(chatId, "Menüden bir işlem seçebilirsin.", { reply_markup: menu });
  } catch (error) {
    console.error("BOT MESSAGE ERROR:", error);
    try {
      await say(chatId, "Bir hata oluştu. Biraz sonra tekrar dene veya destek için @" + adminUser + " hesabına yaz.", { reply_markup: menu });
    } catch {}
  }
}

async function handleCallback(query) {
  if (!query?.data || !query.from || !query.message) return;
  const [action, matchId] = String(query.data).split(":");
  if (action !== "unlock") return;

  try {
    const user = await findUserByTelegramId(query.from.id);
    const { data, error } = await db.rpc("open_locked_match", {
      p_user_id: user.id,
      p_match_id: matchId
    });
    if (error) throw error;

    if (data?.success) {
      await tg("answerCallbackQuery", {
        callback_query_id: query.id,
        text: data.already_unlocked ? "Analiz zaten açık." : "Analiz açıldı."
      });

      // Analiz ve bakiye tek Telegram mesajında gönderilir.
      const { data: match, error: matchError } = await db.from("matches")
        .select("title,match_name,match_date,prediction,analysis_comment,odds,locked_content")
        .eq("id", matchId).single();
      if (matchError) throw matchError;

      const dateText = match.match_date
        ? `\n🗓 ${new Date(match.match_date).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}`
        : "";
      const heading = `⚽ <b>${safe(match.title)}</b>\n🏟 ${safe(match.match_name || "Maç adı belirtilmedi")}${dateText}`;
      const content = matchContent(match);
      await say(query.message.chat.id,
        `${heading}\n\n🔓 <b>${data.already_unlocked ? "Daha önce açtığın analiz" : "Analiz açıldı"}</b>\n\n${content}\n\n🪙 Kalan bakiye: <b>${data.balance} jeton</b>`,
        { reply_markup: menu }
      );
    } else {
      await tg("answerCallbackQuery", {
        callback_query_id: query.id,
        text: data?.message || "İşlem yapılamadı.",
        show_alert: true
      });
      if (data?.message === "Yetersiz jeton") {
        await say(query.message.chat.id,
          `Yeterli jetonun yok.\nGerekli: ${data.required}\nEksik: ${data.missing}\n\nJeton satın almak için menüdeki 🛒 Jeton Satın Al bölümünü kullan.`,
          { reply_markup: menu }
        );
      }
    }
  } catch (error) {
    console.error("BOT CALLBACK ERROR:", error);
    try {
      await tg("answerCallbackQuery", { callback_query_id: query.id, text: "İşlem sırasında hata oluştu.", show_alert: true });
    } catch {}
  }
}

app.post("/telegram/webhook", async (req, res) => {
  res.sendStatus(200);
  const update = req.body;
  if (update?.message) await handleMessage(update.message);
  if (update?.callback_query) await handleCallback(update.callback_query);
});

function adminAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  const expected = process.env.ADMIN_PASSWORD || "";
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Oturum süresi geçersiz. Yeniden giriş yap." });
  }
  next();
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "iddia-rotasi" }));

app.post("/admin/login", (req, res) => {
  const supplied = String(req.body?.password || "");
  const expected = process.env.ADMIN_PASSWORD || "";
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Yönetici şifresi hatalı." });
  }
  res.json({ token: supplied });
});

app.get("/admin/data", adminAuth, async (_req, res) => {
  const [users, matches, transactions, codes, packagesResult, orders] = await Promise.all([
    db.from("bot_users").select("*").order("created_at", { ascending: false }).limit(500),
    db.from("matches").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("wallet_transactions").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("redeem_codes").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("shopier_packages").select("*").order("display_order"),
    db.from("payment_orders").select("*").order("created_at", { ascending: false }).limit(200)
  ]);
  const failed = [users, matches, transactions, codes, packagesResult, orders].find(x => x.error);
  if (failed) return res.status(500).json({ error: failed.error.message });
  res.json({
    users: users.data || [],
    matches: matches.data || [],
    transactions: transactions.data || [],
    codes: codes.data || [],
    packages: packagesResult.data || [],
    orders: orders.data || []
  });
});

// Günlük jeton raporu: yalnızca yeni ödül sistemlerinin tanımlı kazanç türleri sayılır.
const REPORT_EARNING_TYPES = ["daily_reward", "referral_reward", "task_reward", "contest_reward", "giveaway_reward"];
function istanbulDateParts(value) {
  const d = value ? new Date(`${value}T12:00:00+03:00`) : new Date();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = type => parts.find(x => x.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function istanbulDayBounds(day) {
  const start = new Date(`${day}T00:00:00+03:00`);
  const end = new Date(start.getTime() + 86400000);
  return { start: start.toISOString(), end: end.toISOString() };
}
app.get("/admin/daily-report", adminAuth, async (req, res) => {
  try {
    const day = istanbulDateParts(req.query.date);
    const { start, end } = istanbulDayBounds(day);
    const [tx, transfers] = await Promise.all([
      db.from("wallet_transactions").select("id,user_id,amount,transaction_type,description,created_at")
        .gte("created_at", start).lt("created_at", end).gt("amount", 0).in("transaction_type", REPORT_EARNING_TYPES),
      db.from("daily_coin_transfers").select("user_id,amount,transferred_at").eq("report_date", day)
    ]);
    if (tx.error) throw tx.error;
    if (transfers.error) throw transfers.error;
    const transferMap = new Map((transfers.data || []).map(x => [String(x.user_id), x]));
    const grouped = new Map();
    for (const row of (tx.data || [])) {
      const key = String(row.user_id);
      if (transferMap.has(key)) continue;
      const item = grouped.get(key) || { user_id: key, amount: 0, transactions: 0 };
      item.amount += Number(row.amount || 0);
      item.transactions += 1;
      grouped.set(key, item);
    }
    const ids = [...grouped.keys()];
    let users = [];
    if (ids.length) {
      const result = await db.from("bot_users").select("id,telegram_id,username,first_name").in("id", ids);
      if (result.error) throw result.error;
      users = result.data || [];
    }
    const byId = new Map(users.map(u => [String(u.id), u]));
    const items = [...grouped.values()].map(x => ({ ...x, user: byId.get(x.user_id) || null }));
    res.json({ date: day, items, user_count: items.length, total_coins: items.reduce((n, x) => n + x.amount, 0), transferred_count: (transfers.data || []).length });
  } catch (error) {
    console.error("DAILY REPORT ERROR:", error);
    res.status(500).json({ error: error.message || "Günlük rapor alınamadı." });
  }
});
app.post("/admin/daily-report/transferred", adminAuth, async (req, res) => {
  const day = istanbulDateParts(req.body?.date);
  const userId = String(req.body?.user_id || "");
  const amount = Number(req.body?.amount);
  if (!userId || !Number.isSafeInteger(amount) || amount < 1) return res.status(400).json({ error: "Kullanıcı ve geçerli jeton miktarı gerekli." });
  const { error } = await db.from("daily_coin_transfers").upsert({
    report_date: day, user_id: userId, amount, transferred_at: new Date().toISOString()
  }, { onConflict: "report_date,user_id" });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post("/admin/coins", adminAuth, async (req, res) => {
  const telegramId = String(req.body?.telegram_id || "").trim();
  const amount = Number(req.body?.amount);
  const description = String(req.body?.note || "Yönetici bakiye işlemi").slice(0, 500);
  if (!telegramId || !Number.isSafeInteger(amount) || amount === 0) {
    return res.status(400).json({ error: "Telegram kullanıcı ID'si ve sıfırdan farklı tam sayı jeton miktarı gerekli." });
  }
  const { data: user, error: userError } = await db.from("bot_users")
    .select("id,balance").eq("telegram_id", telegramId).single();
  if (userError || !user) return res.status(404).json({ error: "Kullanıcı bulunamadı. Önce botta /start komutunu kullanmalı." });

  const newBalance = Number(user.balance || 0) + amount;
  if (newBalance < 0) return res.status(400).json({ error: "Bakiye eksiye düşemez." });
  const { error: updateError } = await db.from("bot_users")
    .update({ balance: newBalance, updated_at: new Date().toISOString() }).eq("id", user.id);
  if (updateError) return res.status(500).json({ error: updateError.message });

  const { error: txError } = await db.from("wallet_transactions").insert({
    user_id: user.id,
    amount,
    balance_after: newBalance,
    transaction_type: amount > 0 ? "admin_credit" : "admin_debit",
    description
  });
  if (txError) {
    console.error("TRANSACTION INSERT ERROR:", txError);
    return res.status(500).json({ error: "Bakiye güncellendi ancak hareket kaydı yazılamadı: " + txError.message });
  }
  res.json({ ok: true, balance: newBalance });
});

app.post("/admin/matches", adminAuth, async (req, res) => {
  const body = req.body || {};
  const id = body.id || null;
  const title = String(body.title || "").trim();
  const matchName = String(body.match_name || "").trim();
  const prediction = String(body.prediction || "").trim();
  const analysisComment = String(body.analysis_comment || "").trim();
  const odds = String(body.odds || "").trim();
  const price = Number(body.coin_price);

  if (!title || !matchName) {
    return res.status(400).json({ error: "Maç başlığı ve maç adı zorunludur." });
  }
  if (!prediction || !Number.isSafeInteger(price) || price < 0) {
    return res.status(400).json({ error: "Tahmin içeriği ve geçerli jeton fiyatı gerekli. Ücretsiz maç için 0 seç." });
  }

  const combined = [
    `🎯 TAHMİN\n${prediction}`,
    analysisComment ? `📝 YORUM\n${analysisComment}` : "",
    odds ? `📈 ORAN\n${odds}` : ""
  ].filter(Boolean).join("\n\n");

  const payload = {
    title,
    match_name: matchName,
    prediction,
    analysis_comment: analysisComment,
    odds,
    description: combined,
    locked_content: combined,
    coin_price: price,
    match_date: body.match_date || null,
    is_active: body.is_active !== false,
    result_status: "pending",
    result_updated_at: null,
    updated_at: new Date().toISOString()
  };

  const query = id
    ? db.from("matches").update(payload).eq("id", id)
    : db.from("matches").insert(payload);

  const { error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post("/admin/matches/result", adminAuth, async (req, res) => {
  const id = String(req.body?.id || "");
  const resultStatus = String(req.body?.result_status || "");
  if (!id || !["won", "lost"].includes(resultStatus)) {
    return res.status(400).json({ error: "Maç ve geçerli sonuç (won/lost) seçilmelidir." });
  }
  const { error } = await db.from("matches").update({
    result_status: resultStatus,
    is_active: false,
    result_updated_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }).eq("id", id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Mevcut pasife alma işlemi korunur.
app.post("/admin/matches/delete", adminAuth, async (req, res) => {
  const id = String(req.body?.id || "");
  if (!id) return res.status(400).json({ error: "Maç ID gerekli." });
  const { error } = await db.from("matches")
    .update({ is_active: false, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

// Arşivdeki sonuçlanmış maçı kalıcı olarak siler.
app.post("/admin/matches/remove", adminAuth, async (req, res) => {
  const id = String(req.body?.id || "");
  if (!id) return res.status(400).json({ error: "Maç ID gerekli." });

  const { data: match, error: findError } = await db.from("matches")
    .select("id,result_status").eq("id", id).maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!match) return res.status(404).json({ error: "Maç bulunamadı." });
  if (!["won", "lost"].includes(match.result_status)) {
    return res.status(400).json({ error: "Yalnızca sonuçlanmış arşiv maçları silinebilir." });
  }

  const { error } = await db.from("matches").delete().eq("id", id);
  if (error) {
    return res.status(500).json({
      error: "Maç silinemedi. Bu maça bağlı açma kayıtları veritabanında silmeyi engelliyor olabilir: " + error.message
    });
  }
  res.json({ ok: true });
});

// Botu başlatmış, engellenmemiş kullanıcılara duyuru gönderir.
app.post("/admin/broadcast", adminAuth, async (req, res) => {
  const message = String(req.body?.message || "").trim();
  if (!message) return res.status(400).json({ error: "Bildirim mesajı boş olamaz." });
  if (message.length > 4000) return res.status(400).json({ error: "Bildirim en fazla 4000 karakter olabilir." });
  if (!token) return res.status(500).json({ error: "BOT_TOKEN tanımlı değil." });

  const { data: users, error } = await db.from("bot_users")
    .select("telegram_id").or("is_blocked.is.null,is_blocked.eq.false")
    .order("created_at", { ascending: true }).limit(10000);
  if (error) return res.status(500).json({ error: "Kullanıcılar alınamadı: " + error.message });

  let sent = 0;
  let failed = 0;
  for (const user of (users || [])) {
    try {
      // Düz metin gönderilir; kullanıcı mesajındaki HTML karakterleri sorun çıkarmaz.
      await tg("sendMessage", { chat_id: user.telegram_id, text: message });
      sent++;
    } catch (sendError) {
      failed++;
      console.warn("BROADCAST FAILED:", user.telegram_id, sendError.message);
    }
    // Telegram toplu mesaj hız sınırlarına yaklaşmamak için kısa bekleme.
    await new Promise(resolve => setTimeout(resolve, 40));
  }

  res.json({ ok: true, total: (users || []).length, sent, failed });
});

app.post("/admin/codes", adminAuth, async (req, res) => {
  const code = String(req.body?.code || "").trim().toUpperCase();
  const coins = Number(req.body?.coins);
  const maxUses = Number(req.body?.max_uses ?? 1);
  const expiresAt = req.body?.expires_at || null;
  if (!code || !Number.isSafeInteger(coins) || coins < 1 || !Number.isSafeInteger(maxUses) || maxUses < 1) {
    return res.status(400).json({ error: "Kod, pozitif jeton miktarı ve kullanım limiti gerekli." });
  }
  const { error } = await db.from("redeem_codes").insert({
    code, coin_amount: coins, max_uses: maxUses, expires_at: expiresAt, is_active: true
  });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post("/admin/codes/toggle", adminAuth, async (req, res) => {
  const id = String(req.body?.id || "");
  const isActive = Boolean(req.body?.is_active);
  if (!id) return res.status(400).json({ error: "Kod ID gerekli." });
  const { error } = await db.from("redeem_codes").update({ is_active: isActive }).eq("id", id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post("/setup-webhook", adminAuth, async (_req, res) => {
  try {
    if (!appUrl) return res.status(400).json({ error: "APP_URL Render Environment bölümünde tanımlı değil." });
    const result = await tg("setWebhook", {
      url: `${appUrl}/telegram/webhook`,
      drop_pending_updates: true,
      allowed_updates: ["message", "callback_query"]
    });
    res.json({ ok: true, telegram: result.result, message: "Telegram webhook bağlantısı kuruldu." });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Iddia Rotasi listening on ${port}`));
