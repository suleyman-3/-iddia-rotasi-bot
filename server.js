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
    [{ text: "🪙 Jeton Cüzdanım" }, { text: "🎁 Günlük Ödül" }],
    [{ text: "🎉 Çekilişler" }, { text: "👥 Arkadaşını Davet Et" }],
    [{ text: "📋 Sosyal Görevler" }, { text: "⚽ Tahmin Yarışmaları" }],
    [{ text: "🔒 Kilitli Maçlar" }, { text: "🛒 Jeton Satın Al" }],
    [{ text: "🔔 Bildirimler" }, { text: "💬 Destek" }]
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

async function featureSetting(key, fallback) {
  const { data, error } = await db.from("bot_feature_settings").select("setting_value").eq("setting_key", key).maybeSingle();
  if (error) throw error;
  const n = Number(data?.setting_value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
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

async function registerReferral(newUser, referrerId, telegramId) {
  try {
    if (!referrerId || String(referrerId) === String(newUser.id)) return;
    const { data: referrer, error: re } = await db.from("bot_users").select("id,telegram_id").eq("id", referrerId).maybeSingle();
    if (re || !referrer || String(referrer.telegram_id) === String(telegramId)) return;
    // Davet önce beklemeye alınır. Yalnızca Telegram chat_member katılım olayı gelirse geçerli sayılır.
    const { error } = await db.from("bot_referrals").insert({ referrer_user_id: referrer.id, referred_user_id: newUser.id, is_qualified: false });
    if (error && !String(error.code).includes("23505")) throw error;
  } catch (e) { console.warn("REFERRAL REGISTER:", e.message); }
}

async function handleChannelMemberUpdate(update) {
  try {
    const cm = update?.chat_member;
    if (!cm || String(cm.chat?.username || "").toLowerCase() !== "iddiarotasitv") return;
    const oldStatus = cm.old_chat_member?.status;
    const next = cm.new_chat_member;
    const newStatus = next?.status;
    const isJoin = ["member", "administrator", "creator"].includes(newStatus) || (newStatus === "restricted" && next?.is_member === true);
    const wasMember = ["member", "administrator", "creator"].includes(oldStatus) || (oldStatus === "restricted" && cm.old_chat_member?.is_member === true);
    if (!isJoin || wasMember || !next?.user?.id) return;
    const { data: referred } = await db.from("bot_users").select("id").eq("telegram_id", String(next.user.id)).maybeSingle();
    if (!referred) return;
    const { data: referral, error } = await db.from("bot_referrals").select("id,referrer_user_id,is_qualified,created_at").eq("referred_user_id", referred.id).eq("is_qualified", false).maybeSingle();
    if (error || !referral || Number(cm.date || 0) * 1000 < new Date(referral.created_at).getTime()) return;
    const { error: upError } = await db.from("bot_referrals").update({ is_qualified: true, qualified_at: new Date(Number(cm.date || Math.floor(Date.now()/1000))*1000).toISOString() }).eq("id", referral.id).eq("is_qualified", false);
    if (upError) throw upError;
    const { count } = await db.from("bot_referrals").select("id", { count: "exact", head: true }).eq("referrer_user_id", referral.referrer_user_id).eq("is_qualified", true);
    if ((count || 0) >= 10) {
      const reward = await db.rpc("bot_award_referral_milestone", { p_referrer_user_id: referral.referrer_user_id, p_amount: await featureSetting("referral_reward_coins", Number(process.env.REFERRAL_REWARD_COINS || 100)) });
      if (reward.error) throw reward.error;
      if (reward.data?.success) {
        const { data: owner } = await db.from("bot_users").select("telegram_id").eq("id", referral.referrer_user_id).single();
        if (owner?.telegram_id) await say(owner.telegram_id, `🎉 Tebrikler! 10 gerçek kanal davetine ulaştın. <b>${reward.data.reward} jeton</b> kazandın!\nYeni bakiyen: <b>${reward.data.balance}</b>`);
      }
    }
  } catch (e) { console.warn("CHANNEL MEMBER UPDATE:", e.message); }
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

    if (text.startsWith("/start")) {
      const payload = text.split(/\s+/)[1] || "";
      if (payload.startsWith("ref_")) await registerReferral(user, payload.slice(4), msg.from.id);
      await say(chatId, "👋 <b>İddia Rotası'na hoş geldin!</b>\n\nGünlük ödülünü al, arkadaşlarını davet et, çekilişlere ve tahmin yarışmalarına katıl.", { reply_markup: menu });
      return;
    }

    if (text === "🎡 Şans Çarkı" || text === "🎟️ Kod Gir" || text.startsWith("/kod ")) {
      await say(chatId, `Bu özellik web sitemizde kullanılmaya devam ediyor: ${safe("https://iddiarotasitv.netlify.app")}`, { reply_markup: menu });
      return;
    }

    if (text === "🎁 Günlük Ödül" || text === "/gunluk") {
      const dailyAmount = await featureSetting("daily_reward_coins", Number(process.env.DAILY_REWARD_COINS || 10));
      const result = await db.rpc("bot_claim_daily_reward", { p_user_id: user.id, p_amount: dailyAmount });
      if (result.error) throw result.error;
      const d = result.data;
      await say(chatId, d?.success ? `🎉 Günlük ödülün: <b>${d.reward} jeton</b>\nYeni bakiyen: <b>${d.balance}</b>` : `⏳ ${safe(d?.message || "Bugünkü ödülünü zaten aldın.")}`, { reply_markup: menu });
      return;
    }

    if (text === "👥 Arkadaşını Davet Et" || text === "/davet") {
      const link = `https://t.me/${process.env.BOT_USERNAME || "iddiarotasiasistan_bot"}?start=ref_${user.id}`;
      const { count } = await db.from("bot_referrals").select("id", { count: "exact", head: true }).eq("referrer_user_id", user.id).eq("is_qualified", true);
      await say(chatId, `👥 <b>Davet bağlantın</b>\n${safe(link)}\n\nGeçerli kanal üyesi olan 10 farklı arkadaşın botu bu bağlantıyla başlatınca ödül kazanırsın.\nŞu ana kadar doğrulanan davet: <b>${count || 0}/10</b>.`, { reply_markup: menu });
      return;
    }

    if (text === "🎉 Çekilişler" || text === "/cekilis") {
      const { data: rows, error } = await db.from("bot_giveaways").select("id,title,description,prize,ends_at").eq("status", "active").gt("ends_at", new Date().toISOString()).order("ends_at");
      if (error) throw error;
      if (!rows?.length) { await say(chatId, "Şu anda aktif çekiliş yok.", { reply_markup: menu }); return; }
      for (const g of rows) await say(chatId, `🎉 <b>${safe(g.title)}</b>\n🎁 Ödül: ${safe(g.prize)}\n${safe(g.description || "")}\n⏰ Bitiş: ${new Date(g.ends_at).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}`, { reply_markup: { inline_keyboard: [[{ text: "Çekilişe katıl", callback_data: `giveaway:${g.id}` }]] } });
      return;
    }

    if (text === "📋 Sosyal Görevler" || text === "/gorevler") {
      const { data: rows, error } = await db.from("bot_social_tasks").select("id,title,instructions,reward,proof_hint,ends_at").eq("is_active", true).or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`).order("created_at", { ascending: false });
      if (error) throw error;
      if (!rows?.length) { await say(chatId, "Şu anda aktif sosyal görev yok.", { reply_markup: menu }); return; }
      for (const t of rows) await say(chatId, `📋 <b>${safe(t.title)}</b>\n${safe(t.instructions)}\n🎁 Ödül: <b>${t.reward} jeton</b>\nKanıt göndermek için:\n<code>/kanit ${t.id} yaptığın işlemin açıklaması veya bağlantısı</code>`, { reply_markup: menu });
      return;
    }

    if (text === "⚽ Tahmin Yarışmaları" || text === "/yarismalar") {
      const { data: rows, error } = await db.from("bot_prediction_contests").select("id,title,match_name,instructions,closes_at,reward").eq("status", "active").gt("closes_at", new Date().toISOString()).order("closes_at");
      if (error) throw error;
      if (!rows?.length) { await say(chatId, "Şu anda açık tahmin yarışması yok.", { reply_markup: menu }); return; }
      for (const c of rows) await say(chatId, `⚽ <b>${safe(c.title)}</b>\n🏟 ${safe(c.match_name)}\n${safe(c.instructions || "")}\n🎁 Doğru tahmin ödülü: ${c.reward} jeton\nTahmin göndermek için:\n<code>/tahmin ${c.id} tahminin</code>\n⏰ Son katılım: ${new Date(c.closes_at).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}`, { reply_markup: menu });
      return;
    }

    if (text.startsWith("/kanit ")) {
      const m = text.match(/^\/kanit\s+([0-9a-f-]{36})\s+([\s\S]{3,1800})$/i);
      if (!m) { await say(chatId, "Kullanım: /kanit GÖREV_ID yaptığın işlemin bağlantısı veya açıklaması"); return; }
      const { error } = await db.from("bot_social_task_submissions").upsert({ task_id: m[1], user_id: user.id, proof: m[2], status: "pending", reviewed_at: null }, { onConflict: "task_id,user_id" });
      if (error) throw error;
      await say(chatId, "✅ Kanıtın yöneticiye gönderildi. Onaylanınca jetonun hesabına eklenecek.", { reply_markup: menu });
      return;
    }

    if (text.startsWith("/tahmin ")) {
      const m = text.match(/^\/tahmin\s+([0-9a-f-]{36})\s+([\s\S]{1,300})$/i);
      if (!m) { await say(chatId, "Kullanım: /tahmin YARIŞMA_ID tahminin"); return; }
      const { data: contest, error: ce } = await db.from("bot_prediction_contests").select("id,closes_at,status").eq("id", m[1]).maybeSingle();
      if (ce) throw ce;
      if (!contest || contest.status !== "active" || new Date(contest.closes_at) <= new Date()) { await say(chatId, "Bu yarışma kapanmış veya bulunamadı."); return; }
      const { error } = await db.from("bot_prediction_entries").upsert({ contest_id: m[1], user_id: user.id, prediction: m[2] }, { onConflict: "contest_id,user_id" });
      if (error) throw error;
      await say(chatId, "✅ Tahminin kaydedildi. Yarışma kapanana kadar güncelleyebilirsin.", { reply_markup: menu });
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
  try {
    const user = await findUserByTelegramId(query.from.id);
    if (action === "giveaway") {
      const { data: giveaway, error: ge } = await db.from("bot_giveaways").select("id,title,ends_at,channel_required,status").eq("id", matchId).maybeSingle();
      if (ge) throw ge;
      if (!giveaway || giveaway.status !== "active" || new Date(giveaway.ends_at) <= new Date()) throw new Error("Bu çekiliş sona ermiş.");
      if (giveaway.channel_required) {
        const member = await tg("getChatMember", { chat_id: process.env.TELEGRAM_CHANNEL || "@iddiarotasitv", user_id: query.from.id });
        const ms = member.result;
        const joined = ["creator", "administrator", "member"].includes(ms?.status) || (ms?.status === "restricted" && ms?.is_member === true);
        if (!joined) throw new Error("Katılmak için önce Telegram kanalımıza üye olmalısın: @iddiarotasitv");
      }
      const { error } = await db.from("bot_giveaway_entries").upsert({ giveaway_id: giveaway.id, user_id: user.id }, { onConflict: "giveaway_id,user_id", ignoreDuplicates: true });
      if (error) throw error;
      await tg("answerCallbackQuery", { callback_query_id: query.id, text: "Çekilişe katılımın kaydedildi." });
      await say(query.message.chat.id, `🎉 <b>${safe(giveaway.title)}</b> çekilişine katılımın kaydedildi!`, { reply_markup: menu });
      return;
    }
    if (action !== "unlock") return;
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
      await tg("answerCallbackQuery", { callback_query_id: query.id, text: error.message || "İşlem sırasında hata oluştu.", show_alert: true });
    } catch {}
  }
}

app.post("/telegram/webhook", async (req, res) => {
  res.sendStatus(200);
  const update = req.body;
  if (update?.message) await handleMessage(update.message);
  if (update?.callback_query) await handleCallback(update.callback_query);
  if (update?.chat_member) await handleChannelMemberUpdate(update);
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
  const now = new Date().toISOString();
  await Promise.all([
    db.from("bot_giveaways").update({ status: "completed" }).eq("status", "active").lte("ends_at", now),
    db.from("bot_social_tasks").update({ is_active: false }).eq("is_active", true).not("ends_at", "is", null).lte("ends_at", now),
    db.from("bot_prediction_contests").update({ status: "closed" }).eq("status", "active").lte("closes_at", now)
  ]);
  const [users, matches, transactions, codes, packagesResult, orders, giveaways, giveawayEntries, tasks, submissions, contests, entries, referrals, featureSettings] = await Promise.all([
    db.from("bot_users").select("*").order("created_at", { ascending: false }).limit(500),
    db.from("matches").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("wallet_transactions").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("redeem_codes").select("*").order("created_at", { ascending: false }).limit(300),
    db.from("shopier_packages").select("*").order("display_order"),
    db.from("payment_orders").select("*").order("created_at", { ascending: false }).limit(200),
    db.from("bot_giveaways").select("*").order("created_at", { ascending: false }).limit(200),
    db.from("bot_giveaway_entries").select("*,bot_users(telegram_id,username,first_name)").order("created_at", { ascending: false }).limit(2000),
    db.from("bot_social_tasks").select("*").order("created_at", { ascending: false }).limit(200),
    db.from("bot_social_task_submissions").select("*,bot_users(telegram_id,username,first_name),bot_social_tasks(title,reward)").order("created_at", { ascending: false }).limit(500),
    db.from("bot_prediction_contests").select("*").order("created_at", { ascending: false }).limit(200),
    db.from("bot_prediction_entries").select("*,bot_users(telegram_id,username,first_name)").order("created_at", { ascending: false }).limit(1000),
    db.from("bot_referrals").select("*,referrer:bot_users!bot_referrals_referrer_user_id_fkey(telegram_id,username,first_name),referred:bot_users!bot_referrals_referred_user_id_fkey(telegram_id,username,first_name)").order("created_at", { ascending: false }).limit(1000),
    db.from("bot_feature_settings").select("setting_key,setting_value")
  ]);
  const failed = [users, matches, transactions, codes, packagesResult, orders, giveaways, giveawayEntries, tasks, submissions, contests, entries, referrals, featureSettings].find(x => x.error);
  if (failed) return res.status(500).json({ error: failed.error.message });
  res.json({
    users: users.data || [],
    matches: matches.data || [],
    transactions: transactions.data || [],
    codes: codes.data || [],
    packages: packagesResult.data || [],
    orders: orders.data || [], giveaways: giveaways.data || [], giveawayEntries: giveawayEntries.data || [], tasks: tasks.data || [],
    submissions: submissions.data || [], contests: contests.data || [], entries: entries.data || [], referrals: referrals.data || [], featureSettings: featureSettings.data || []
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

// --- Topluluk özellikleri yönetim API'leri ---
app.post("/admin/giveaways", adminAuth, async (req, res) => {
  const b = req.body || {}; const payload = { title: String(b.title || "").trim(), description: String(b.description || "").trim(), prize: String(b.prize || "").trim(), ends_at: b.ends_at, channel_required: b.channel_required !== false };
  if (!payload.title || !payload.prize || !payload.ends_at || new Date(payload.ends_at) <= new Date()) return res.status(400).json({ error: "Başlık, ödül ve gelecekte bir bitiş tarihi gerekli." });
  const q = b.id ? db.from("bot_giveaways").update(payload).eq("id", b.id) : db.from("bot_giveaways").insert({ ...payload, status: "active" });
  const { error } = await q; if (error) return res.status(500).json({ error: error.message }); res.json({ ok: true });
});
app.post("/admin/giveaways/status", adminAuth, async (req, res) => { const { id, status } = req.body || {}; if (!id || !["active","cancelled","completed"].includes(status)) return res.status(400).json({ error: "Geçersiz işlem." }); const { error } = await db.from("bot_giveaways").update({ status }).eq("id", id); if (error) return res.status(500).json({ error: error.message }); res.json({ ok: true }); });
app.post("/admin/giveaways/draw", adminAuth, async (req, res) => { const id = String(req.body?.id || ""); const { data: g, error: ge } = await db.from("bot_giveaways").select("*").eq("id", id).maybeSingle(); if (ge) return res.status(500).json({ error: ge.message }); if (!g) return res.status(404).json({ error: "Çekiliş bulunamadı." }); if (g.winner_user_id || g.status === "completed") return res.status(400).json({ error: "Bu çekiliş daha önce sonuçlandırılmış." }); const { data: es, error } = await db.from("bot_giveaway_entries").select("user_id").eq("giveaway_id", id); if (error) return res.status(500).json({ error: error.message }); if (!es?.length) return res.status(400).json({ error: "Katılımcı yok." }); const winner = es[crypto.randomInt(es.length)]; const { data: u } = await db.from("bot_users").select("telegram_id").eq("id", winner.user_id).single(); const upd = await db.from("bot_giveaways").update({ status: "completed", winner_user_id: winner.user_id }).eq("id", id); if (upd.error) return res.status(500).json({ error: upd.error.message }); if (u?.telegram_id) { try { await say(u.telegram_id, `🎉 Tebrikler! <b>${safe(g.title)}</b> çekilişini kazandın. Ödül: ${safe(g.prize)}. Yönetici seninle iletişime geçecek.`); } catch {} } await tg("sendMessage", { chat_id: process.env.TELEGRAM_CHANNEL || "@iddiarotasitv", text: `🎉 ${g.title} çekilişinin kazananı belirlendi! Kazanan kullanıcıya bot üzerinden bilgi verildi.` }).catch(()=>{}); res.json({ ok: true, winner_user_id: winner.user_id, participant_count: es.length }); });
app.post("/admin/giveaways/delete", adminAuth, async (req,res) => { const { error } = await db.from("bot_giveaways").delete().eq("id", req.body?.id); if(error) return res.status(500).json({error:error.message}); res.json({ok:true}); });

app.post("/admin/tasks", adminAuth, async (req,res) => { const b=req.body||{}; const payload={title:String(b.title||"").trim(),instructions:String(b.instructions||"").trim(),reward:Number(b.reward),proof_hint:String(b.proof_hint||""),ends_at:b.ends_at||null,is_active:b.is_active!==false}; if(!payload.title||!payload.instructions||!Number.isSafeInteger(payload.reward)||payload.reward<1) return res.status(400).json({error:"Görev başlığı, açıklaması ve pozitif ödül gerekli."}); const q=b.id?db.from("bot_social_tasks").update(payload).eq("id",b.id):db.from("bot_social_tasks").insert(payload); const {error}=await q; if(error)return res.status(500).json({error:error.message});res.json({ok:true}); });
app.post("/admin/tasks/status", adminAuth, async(req,res)=>{const {id,is_active}=req.body||{};const {error}=await db.from("bot_social_tasks").update({is_active:Boolean(is_active)}).eq("id",id);if(error)return res.status(500).json({error:error.message});res.json({ok:true});});
app.post("/admin/tasks/delete", adminAuth, async(req,res)=>{const {error}=await db.from("bot_social_tasks").delete().eq("id",req.body?.id);if(error)return res.status(500).json({error:error.message});res.json({ok:true});});
app.post("/admin/tasks/review", adminAuth, async(req,res)=>{const id=String(req.body?.id||"");const status=String(req.body?.status||"");if(!id||!['approved','rejected'].includes(status))return res.status(400).json({error:"Geçersiz inceleme."});const result=await db.rpc("bot_review_task_submission",{p_submission_id:id,p_status:status});if(result.error)return res.status(400).json({error:result.error.message});res.json({ok:true,result:result.data});});

app.post("/admin/contests", adminAuth, async(req,res)=>{const b=req.body||{};const payload={title:String(b.title||"").trim(),match_name:String(b.match_name||"").trim(),instructions:String(b.instructions||""),closes_at:b.closes_at,reward:Number(b.reward||0)};if(!payload.title||!payload.match_name||!payload.closes_at||new Date(payload.closes_at)<=new Date()||!Number.isSafeInteger(payload.reward)||payload.reward<0)return res.status(400).json({error:"Başlık, maç, gelecek kapanış tarihi ve geçerli ödül gerekli."});const q=b.id?db.from("bot_prediction_contests").update(payload).eq("id",b.id):db.from("bot_prediction_contests").insert({...payload,status:"active"});const {error}=await q;if(error)return res.status(500).json({error:error.message});res.json({ok:true});});
app.post("/admin/contests/finish", adminAuth, async(req,res)=>{const id=String(req.body?.id||"");const resultText=String(req.body?.result_text||"").trim();if(!id||!resultText)return res.status(400).json({error:"Yarışma ve doğru tahmin gerekli."});const {data,error}=await db.rpc("bot_finish_contest",{p_contest_id:id,p_result_text:resultText});if(error)return res.status(400).json({error:error.message});res.json({ok:true,...(data||{})});});
app.post("/admin/contests/status",adminAuth,async(req,res)=>{const {id,status}=req.body||{};if(!id||!['active','closed','cancelled'].includes(status))return res.status(400).json({error:"Geçersiz durum."});const {error}=await db.from("bot_prediction_contests").update({status}).eq("id",id);if(error)return res.status(500).json({error:error.message});res.json({ok:true});});
app.post("/admin/contests/delete",adminAuth,async(req,res)=>{const {error}=await db.from("bot_prediction_contests").delete().eq("id",req.body?.id);if(error)return res.status(500).json({error:error.message});res.json({ok:true});});

app.post("/admin/feature-settings", adminAuth, async(req,res)=>{const b=req.body||{};const entries=[['daily_reward_coins',b.daily_reward_coins],['referral_reward_coins',b.referral_reward_coins]];for(const [setting_key,value] of entries){const n=Number(value);if(!Number.isSafeInteger(n)||n<1||n>100000)return res.status(400).json({error:"Ödül miktarı 1 ile 100000 arasında tam sayı olmalı."});const {error}=await db.from("bot_feature_settings").upsert({setting_key,setting_value:String(n),updated_at:new Date().toISOString()},{onConflict:"setting_key"});if(error)return res.status(500).json({error:error.message});}res.json({ok:true});});

app.post("/setup-webhook", adminAuth, async (_req, res) => {
  try {
    if (!appUrl) return res.status(400).json({ error: "APP_URL Render Environment bölümünde tanımlı değil." });
    const result = await tg("setWebhook", {
      url: `${appUrl}/telegram/webhook`,
      drop_pending_updates: true,
      allowed_updates: ["message", "callback_query", "chat_member"]
    });
    res.json({ ok: true, telegram: result.result, message: "Telegram webhook bağlantısı kuruldu." });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`Iddia Rotasi listening on ${port}`));
