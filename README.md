# İddia Rotası Telegram Botu + Yönetim Paneli

Bu paket kaynak koddur; kendiliğinden yayına çıkmaz. Telegram botunun çalışması için Node.js uygulamasının internete açık bir sunucuda sürekli çalışması gerekir.

## Gerekli ortam değişkenleri
`.env.example` içindeki alanları hosting sağlayıcısında Environment / Variables bölümüne girin:
- `BOT_TOKEN`: BotFather bot tokenı
- `SUPABASE_URL`: mevcut Supabase proje URL'si
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase Settings > API Keys içindeki secret/service_role anahtarı. YALNIZCA sunucu ortamında saklayın; tarayıcıya, GitHub'a veya sohbete koymayın.
- `ADMIN_PASSWORD`: güçlü yönetici şifresi
- `APP_URL`: uygulamanın yayındaki HTTPS adresi
- Shopier bağlantıları varsayılan olarak `.env.example` içindedir.

## Yayına alma
1. Bu klasörü Node.js destekleyen bir hosting hizmetine yükleyin.
2. Build komutu gerekmez; Start command `npm start`.
3. Ortam değişkenlerini ekleyin.
4. `https://UYGULAMA-ADRESI/health` açıldığında `{"ok":true,...}` görünmeli.
5. Yönetim paneline girip Telegram bağlantısı sekmesindeki `Botu bağla` düğmesine basın.

## Önemli
- Mevcut Supabase projenizde daha önce kurduğunuz tablolar kullanılmaktadır.
- Bu uygulama mevcut Netlify sitenize dokunmaz.
- Shopier linkleri sadece ödeme sayfasına yönlendirir. Otomatik ödeme doğrulaması yoktur; ödeme kontrolü ve jeton yükleme panelden manuel yapılır.
- Supabase tablo alan adları daha önce yüklenen SQL şemanızla uyuşmazsa ilgili alan adları uyarlanmalıdır. İlk yayına almadan önce `/health`, yönetici girişi, kullanıcı listesi ve test amaçlı düşük jetonlu bir maçla kontrol edin.
- Bu başlangıç sürümünde bildirim tercihleri, gelişmiş içerik gösterimi, maç silme/pasife alma ve otomatik Shopier ödeme doğrulaması henüz tamamlanmış değildir. Yönetim paneli ve botun Supabase alan eşleşmeleri canlı test gerektirir.
