# Mimari

Mesafeler bilinçli olarak küçük tutulmuş, derleme adımı olmayan bir statik web uygulamasıdır. Tüm uygulama `assets/js/app.js` içinde, tek dosyada yaşar ve dosya yukarıdan aşağıya şu bölümlere ayrılır.

## Veri modeli

```text
route = {
  id, name, color,
  pts:        [{lat, lng}, ...]   kullanıcının koyduğu marker'lar (tek gerçek kaynak)
  snap:       boolean             "yola oturt" açık mı
  snapGeom:   [[lat,lng], ...]    sunucudan gelen yaya yolu geometrisi (yalnızca bellekte)
  snappedLen: metre | null        sunucunun verdiği toplam uzunluk
  legs:       [metre, ...]        bölüm bölüm uzunluklar
  legGeoms:   [[[lat,lng],...]]   bölüm bölüm geometri (yalnızca bellekte)
  pending, snapErr                yol isteği sürüyor / başarısız oldu
  casing, polyline, markers[]     Leaflet nesneleri
}
```

`pts` her şeyin kaynağıdır. Düz çizgi mesafesi, kayıt, paylaşım bağlantısı ve GPX bu diziden üretilir. `snapGeom`, `snappedLen` ve `legs` ise türetilmiş veridir; `pts` değişince yeniden hesaplanır.

## Akış

```text
tıklama / sürükleme / geri al
        │
        ▼
   r.pts değişir ─► rebuildMarkers ─► refresh(r)
                                         │
                          ┌──────────────┼───────────────┐
                          ▼              ▼               ▼
                      drawLine     snapRoute (açıksa)   persist (300 ms)
                                    Valhalla POST        localStorage
                          │
                          ▼
                renderPanel + renderRoutes
```

`snapRoute` eşzamansız çalıştığı için her çağrıda bir `Symbol` belirteci üretir. Yanıt döndüğünde belirteç değişmişse sonuç atılır. Bu, hızlı ardışık marker eklemelerinde eski yanıtın yeni durumu ezmesini engeller. Temizleme, silme ve "yola oturt"u kapatma da `cancelSnap` ile yoldaki isteği geçersiz kılar.

## Geri alma

`undoStack` her değişiklikten önceki durumu tutar: nokta ekleme, sürükleme ve temizlemede rotanın eski `pts` dizisi, rota silmede rotanın kendisi, rota eklemede kimliği. `undo()` bunları yapılış sırasının tersine uygular ve ilgili rotayı aktif yapar. Yığın yalnızca bellektedir (son 100 adım); yenilemeden sonra "Geri al" aktif rotanın son noktasını siler.

## Kalıcılık ve veri kaybı korumaları

- Kayıt `localStorage` altında `ym_state_v1` anahtarıyla tutulur. Yazma 300 ms geciktirilir (sürüklerken her piksel için yazmamak için) ama `pagehide` ve `visibilitychange` olaylarında **hemen** yazılır. Aksi halde düzenlemeden hemen sonra sekmeyi kapatmak son değişikliği kaybettirirdi.
- Haritanın konumu (`m`) ve aktif rota (`a`) da saklanır; sayfa kaldığı yerden açılır. Bu alanların olmadığı eski kayıtlarda harita aktif rotaya sığdırılır.
- Paylaşım bağlantısı açıldığında rotalar kayıtlı olanların **yanına eklenir**, yerine geçmez. Noktaları aynı olan rota tekrar eklenmez. Bağlantıyı açan kişinin kendi rotalarının ezilmemesi bu kuralın amacıdır.
- Uygulama zaten açıkken adres çubuğuna paylaşım linki yapıştırılırsa sayfa yenilenmez; `hashchange` dinleyicisi bunu yakalar.

## Paylaşım biçimi

Bağlantı `#s=` ardından base64 kodlu JSON taşır. Her rota için noktalar Google polyline algoritmasıyla (1e5 hassasiyet) sıkıştırılır, böylece uzun rotalar bile makul uzunlukta bir URL'e sığar. URL parçası (`#` sonrası) tarayıcı tarafından sunucuya gönderilmez.

## Harita katmanları

`BASEMAPS` nesnesi her katmanı bir ya da birkaç Leaflet karo katmanı olarak tanımlar (Uydu, görüntü ve etiket olmak üzere iki katmandır). Yeni bir katman eklemek bu nesneye bir giriş eklemekten ibarettir. Detay, Açık ve Koyu aynı OSM karolarını kullanır; renkleri `app.css` içindeki `t-*` sınıfları CSS filtresiyle ayarlar. Esri'nin gri karoları zoom 16'da bittiği için yakında sokak adları bulanıklaşıyordu. Seçilen katman kayıtla birlikte saklanır.

## Önbellek sürümleme

GitHub Pages dosyaları yaklaşık 10 dakika önbelleğe aldırır. `index.html` yenilenip `app.js` eski kalırsa kullanıcı yeni sayfayı eski kodla çalıştırır. Bu yüzden `index.html` içindeki `assets/` altındaki tüm adresler (Leaflet dahil) `?v=<sürüm>` taşır ve arayüzdeki sürüm etiketiyle aynı olmak zorundadır. **Her sürümde ikisini birlikte artır**; e2e testi uyuşmazlığı yakalar.

## Duyarlı davranış

`fitPad()` panelin kapladığı alanı hesaba katarak harita sığdırma payını belirler: masaüstünde sol sütun, 690 px altında üstteki arama kutusu ile alttaki panel. Eşik `isNarrow()` ve `app.css` içinde aynı olmalıdır. Bu hesap olmadan dar ekranda sığdırma "yer yok" sonucuna varır ve harita dünya ölçeğine uzaklaşır. Mobilde panel katlı açılır; haritaya dokunmak onu yeniden katlar.

## Arayüz ilkeleri

- **Tek renk rotanın rengidir.** Arayüzün kendi vurgu rengi yoktur; aktif rotanın rengi `--c` ile panele geçer. Palet beyaz rakamla ve açık/koyu altlıkta okunacak şekilde seçildi. 1.0.x renkleri `OLD_COLORS` ile yeni karşılığına çevrilir.
- **Hat şeması.** `strip()` her rotayı en uzun rotaya oranlı bir çubuk, noktaları da üstünde bölüm uzunluklarına oranlı duraklar olarak çizer.
- **Aktif olmayan rota tıklamayı almaz.** Aynı sokaktan geçen ikinci rotayı çizerken tıklama her zaman aktif rotaya nokta ekler.
- **Açık menü önce kapanır.** Nokta menüsü, katman menüsü ya da arama sonucu açıkken haritaya tıklamak nokta eklemez.

## Üçüncü taraf servisler

| Servis | Kullanım | Not |
|---|---|---|
| OSM / Esri karoları (opsiyonel CARTO) | Harita | Atıf (attribution) zorunludur, görünür bırakılır. CARTO anahtar ister; `config.js` içinde `cartoKey` doluysa kullanılır, boşsa aynı katmanlar Esri'den gelir |
| Nominatim | Arama | Otomatik tamamlama yasak: yalnızca Enter ile arar |
| FOSSGIS Valhalla | Yola oturtma | `costing: pedestrian`. Hata olursa geçici olarak düz çizgiye düşer; tercih açık kalır, bağlantı gelince, sekmeye dönülünce ya da rota değişince yeniden denenir |

## Neden framework yok

Uygulamanın durumu küçük ve tek bir sayfada. Derleme zinciri eklemek, "indir ve aç" kolaylığını bozar ve bakım yükü getirir. Dosya büyürse ilk adım `app.js` dosyasını ES modüllerine bölmek olur (harita, rota durumu, servisler, arayüz).
