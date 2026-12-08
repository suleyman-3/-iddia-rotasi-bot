import express from "express";
import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const required = ["BOT_TOKEN","SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","ADMIN_PASSWORD","APP_URL"];
for (const k of required) if (!process.env[k]) console.warn(`MISSING ENV: ${k}`);
const app = express();
app.use(express.json({limit:"1mb"}));
const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname,"../public")));
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const token = process.env.BOT_TOKEN;
const api = `https://api.telegram.org/bot${token}`;
const adminUser = (process.env.ADMIN_TELEGRAM || "suskunkartal").replace(/^@/,"");
const packages = [
  {key:"kesif",name:"Keşif Paketi",coins:200,url:process.env.SHOPIER_KESIF},
  {key:"pro",name:"Pro Paket",coins:500,url:process.env.SHOPIER_PRO},
  {key:"efsane",name:"Efsane Paket",coins:1500,url:process.env.SHOPIER_EFSANE}
];
const menu = {keyboard:[
  [{text:"🎡 Şans Çarkı"},{text:"🪙 Jeton Cüzdanım"}],
  [{text:"🔒 Kilitli Maçlar"},{text:"🎟️ Kod Gir"}],
  [{text:"🛒 Jeton Satın Al"},{text:"🔔 Bildirimler"}],
  [{text:"💬 Destek"}]
],resize_keyboard:true};
async function tg(method,body){const r=await fetch(`${api}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return r.json();}
async function say(chat_id,text,extra={}){return tg("sendMessage",{chat_id,text,parse_mode:"HTML",...extra});}
async function userFor(from){
  const row={telegram_id:String(from.id),username:from.username||null,first_name:from.first_name||null};
  const {data,error}=await db.from("bot_users").upsert(row,{onConflict:"telegram_id"}).select().single();
  if(error) throw error; return data;
}
async function wallet(uid){
  const {data,error}=await db.from("bot_users").select("*").eq("telegram_id",String(uid)).single();
  if(error) throw error; return data;
}
async function handle(msg){
  if(!msg?.chat || msg.chat.type!=="private" || !msg.from) return;
  const chat=msg.chat.id, text=(msg.text||"").trim();
  try{
    await userFor(msg.from);
    if(text==="/start"){
      await say(chat,"👋 <b>İddia Rotası'na hoş geldin!</b>\n\nJetonlarını biriktir, kilitli maç analizlerini aç ve haftalık şans çarkını çevir.",{reply_markup:menu}); return;
    }
    if(text==="🎡 Şans Çarkı" || text==="/cark"){
      const {data,error}=await db.rpc("spin_weekly_wheel",{p_user_id:String(msg.from.id)});
      if(error) throw error;
      const prize=typeof data==="number"?data:(data?.prize ?? data?.coins ?? null);
      await say(chat,prize?`🎉 Tebrikler! <b>${prize} jeton</b> kazandın!`:`⏳ Bu haftaki çark hakkını zaten kullandın.`,{reply_markup:menu});return;
    }
    if(text==="🪙 Jeton Cüzdanım" || text==="/cuzdan"){
      const u=await wallet(msg.from.id); await say(chat,`🪙 Cüzdan bakiyen: <b>${u.coins ?? u.balance ?? 0} jeton</b>`,{reply_markup:menu});return;
    }
    if(text==="🔒 Kilitli Maçlar" || text==="/maclar"){
      const {data,error}=await db.from("matches").select("*").eq("is_active",true).order("created_at",{ascending:false});
      if(error) throw error;
      if(!data?.length){await say(chat,"Şu anda satışta maç analizi bulunmuyor.",{reply_markup:menu});return;}
      for(const m of data){
        const title=m.title || [m.home_team,m.away_team].filter(Boolean).join(" - ") || "Maç analizi";
        const cost=m.coin_price ?? m.price_coins ?? 0;
        await say(chat,`⚽ <b>${title}</b>\n🪙 Açma bedeli: ${cost} jeton`,{reply_markup:{inline_keyboard:[[{text:"🔓 Analizi Aç",callback_data:`unlock:${m.id}`}]]}});
      } return;
    }
    if(text==="🎟️ Kod Gir"){
      await say(chat,"Hediye kodunu şu formatta gönder:\n<code>/kod KODUNUZ</code>",{reply_markup:menu});return;
    }
    if(text.startsWith("/kod ")){
      const {data,error}=await db.rpc("redeem_gift_code",{p_user_id:String(msg.from.id),p_code:text.slice(5).trim()});
      if(error) throw error;
      await say(chat,"✅ Kod işlendi. Jeton bakiyeni cüzdanından kontrol edebilirsin.",{reply_markup:menu});return;
    }
    if(text==="🛒 Jeton Satın Al"){
      const rows=packages.map(p=>[{text:`${p.name} · ${p.coins} jeton`,url:p.url}]);
      await say(chat,"Satın almak istediğin paketi seç. Ödeme sonrası siparişini kontrol edip jetonunu yönetim panelinden hesabına ekleyebilirim.",{reply_markup:{inline_keyboard:rows}});return;
    }
    if(text==="🔔 Bildirimler"){
      await say(chat,"Bildirim tercihleri yakında yönetim panelinden açılıp kapatılabilecek.",{reply_markup:menu});return;
    }
    if(text==="💬 Destek"){
      await say(chat,`Destek için yöneticimize yazabilirsin: @${adminUser}`,{reply_markup:{inline_keyboard:[[{text:"💬 Yöneticiye yaz",url:`https://t.me/${adminUser}`}]]}});return;
    }
    await say(chat,"Menüden bir işlem seçebilirsin.",{reply_markup:menu});
  }catch(e){console.error("BOT ERROR",e);await say(chat,"Bir hata oluştu. Lütfen biraz sonra tekrar dene veya destek için @"+adminUser+" hesabına yaz.");}
}
async function callback(q){
  const [action,id]=String(q.data||"").split(":");
  if(action==="unlock"){
    try{
      const {data,error}=await db.rpc("open_locked_match",{p_user_id:String(q.from.id),p_match_id:id});
      if(error) throw error;
      const body=typeof data==="string"?data:JSON.stringify(data);
      await tg("answerCallbackQuery",{callback_query_id:q.id,text:"İşlem tamamlandı."});
      await say(q.message.chat.id,"🔓 Maç açma işlemi sonucu:\n"+body);
    }catch(e){
      await tg("answerCallbackQuery",{callback_query_id:q.id,text:"Yetersiz jeton veya işlem hatası.",show_alert:true});
      await say(q.message.chat.id,`Jetonun yeterli değilse Jeton Satın Al bölümünü kullanabilir veya @${adminUser} hesabına yazabilirsin.`,{reply_markup:menu});
    }
  }
}
app.post("/telegram/webhook",async(req,res)=>{
  res.sendStatus(200);
  const u=req.body;
  if(u.message) await handle(u.message);
  if(u.callback_query) await callback(u.callback_query);
});
const auth=(req,res,next)=>{
  const h=req.headers.authorization||"";
  const got=h.startsWith("Bearer ")?h.slice(7):"";
  const a=Buffer.from(got),b=Buffer.from(process.env.ADMIN_PASSWORD||"");
  if(a.length!==b.length || !crypto.timingSafeEqual(a,b)) return res.status(401).json({error:"Yetkisiz"});
  next();
};
app.get("/health",(req,res)=>res.json({ok:true,service:"iddia-rotasi"}));
app.post("/admin/login",(req,res)=>{
  const p=String(req.body?.password||"");
  const a=Buffer.from(p),b=Buffer.from(process.env.ADMIN_PASSWORD||"");
  if(a.length!==b.length || !crypto.timingSafeEqual(a,b)) return res.status(401).json({error:"Şifre hatalı"});
  res.json({token:p});
});
app.get("/admin/data",auth,async(req,res)=>{
  const [users,matches,tx,codes]=await Promise.all([
    db.from("bot_users").select("*").order("created_at",{ascending:false}).limit(300),
    db.from("matches").select("*").order("created_at",{ascending:false}).limit(200),
    db.from("wallet_transactions").select("*").order("created_at",{ascending:false}).limit(300),
    db.from("redeem_codes").select("*").order("created_at",{ascending:false}).limit(200)
  ]);
  const err=[users,matches,tx,codes].find(x=>x.error);if(err)return res.status(500).json({error:err.error.message});
  res.json({users:users.data,matches:matches.data,transactions:tx.data,codes:codes.data});
});
app.post("/admin/coins",auth,async(req,res)=>{
  const {telegram_id,amount,note}=req.body||{};
  if(!telegram_id || !Number.isInteger(Number(amount)) || Number(amount)===0) return res.status(400).json({error:"Kullanıcı ve sıfırdan farklı tam sayı jeton miktarı gerekli"});
  const {data:user,error:ue}=await db.from("bot_users").select("*").eq("telegram_id",String(telegram_id)).single();
  if(ue)return res.status(404).json({error:"Kullanıcı bulunamadı"});
  const field=Object.hasOwn(user,"coins")?"coins":"balance";
  const next=Number(user[field]||0)+Number(amount);
  if(next<0)return res.status(400).json({error:"Bakiye eksiye düşemez"});
  const {error}=await db.from("bot_users").update({[field]:next}).eq("telegram_id",String(telegram_id));
  if(error)return res.status(500).json({error:error.message});
  await db.from("wallet_transactions").insert({telegram_id:String(telegram_id),amount:Number(amount),type:Number(amount)>0?"admin_credit":"admin_debit",description:note||"Yönetici işlemi"});
  res.json({ok:true,balance:next});
});
app.post("/admin/matches",auth,async(req,res)=>{
  const {id,title,description,coin_price,is_active=true}=req.body||{};
  if(!title || !Number.isInteger(Number(coin_price)) || Number(coin_price)<0)return res.status(400).json({error:"Maç adı ve jeton fiyatı gerekli"});
  const payload={title,description:description||"",coin_price:Number(coin_price),is_active};
  const q=id?db.from("matches").update(payload).eq("id",id):db.from("matches").insert(payload);
  const {error}=await q;if(error)return res.status(500).json({error:error.message});res.json({ok:true});
});
app.post("/admin/codes",auth,async(req,res)=>{
  const {code,coins,max_uses=1,expires_at=null}=req.body||{};
  if(!code || !Number.isInteger(Number(coins)) || Number(coins)<1)return res.status(400).json({error:"Kod ve jeton miktarı gerekli"});
  const {error}=await db.from("redeem_codes").insert({code:String(code).toUpperCase(),coin_amount:Number(coins),max_uses:Number(max_uses),expires_at});
  if(error)return res.status(500).json({error:error.message});res.json({ok:true});
});
app.post("/setup-webhook",auth,async(req,res)=>{
  const url=`${process.env.APP_URL}/telegram/webhook`;
  const result=await fetch(`${api}/setWebhook`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url,drop_pending_updates:true})});
  res.status(result.status).json(await result.json());
});
const port=process.env.PORT||3000;
app.listen(port,()=>console.log(`Iddia Rotasi listening on ${port}`));
